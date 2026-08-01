import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify from 'fastify';

import { authenticateUser, registerAccountRoutes } from './account-routes.js';
import { authenticateAdmin, registerAdminRoutes } from './admin-routes.js';
import { normalizeSpeechText, sha256Hex } from './audio-key.js';
import { AudioService } from './audio-service.js';
import {
  findAudioById,
  findReadyAudioByText,
  findReadyAudioTextHashes,
} from './db.js';
import { registerSiteRoutes } from './site-routes.js';

const POS_VALUES = new Set(['n', 'v', 'a', 's', 'r']);
const MAX_RESOLVE_BATCH_TEXTS = 500;

function parseLimit(value, fallback = 20, max = 100) {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isInteger(parsed)
    ? Math.min(max, Math.max(1, parsed))
    : fallback;
}

function validateText(value, maxLength) {
  if (typeof value !== 'string') return null;
  const text = normalizeSpeechText(value);
  if (!text || text.length > maxLength) return null;
  return text;
}

function validateSpeed(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  if (value < 0.25 || value > 4) return undefined;
  return value;
}

function publicAudio(asset, request, config, url) {
  const apiBaseUrl =
    config.publicBaseUrl || `${request.protocol}://${request.host}`;
  return {
    id: asset.id,
    text: asset.text_value,
    provider: asset.provider,
    model: asset.model,
    voice: asset.voice,
    speed: asset.speed != null ? Number(asset.speed) : null,
    mimeType: asset.mime_type,
    byteSize: Number(asset.byte_size),
    sha256: asset.sha256,
    url: url || `${apiBaseUrl}/v1/audio/${asset.id}/file`,
    aiGenerated: true,
    disclosure: '此音訊由 AI 語音合成，並非真人錄音。',
    createdAt: asset.created_at,
  };
}

function createLoginGuard(pool, config) {
  return async (request, reply) => {
    if (await authenticateUser(pool, request)) return;
    if (await authenticateAdmin(pool, request, config)) return;
    return reply.code(401).send({
      error: 'unauthorized',
      message: '請先登入',
    });
  };
}

export async function buildApp({ config, pool, storage, ttsProvider, fetchImpl = fetch }) {
  const app = Fastify({
    logger: { level: config.logLevel },
    trustProxy: config.trustProxy,
    bodyLimit: 6 * 1024 * 1024,
  });
  const audioService = new AudioService({
    config,
    pool,
    storage,
    provider: ttsProvider,
  });

  await app.register(helmet, {
    global: true,
    contentSecurityPolicy: {
      directives: {
        // /admin loads the Cloudflare Turnstile widget: its script and the
        // challenge iframe it renders both come from challenges.cloudflare.com.
        'script-src': ["'self'", 'https://challenges.cloudflare.com'],
        'frame-src': ["'self'", 'https://challenges.cloudflare.com'],
      },
    },
  });
  await app.register(cors, {
    origin: config.corsOrigins,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });
  await app.register(rateLimit, {
    max: 120,
    timeWindow: '1 minute',
    allowList: async (request) => {
      // admin（API key 或管理後台 session）一律放行，不受速率限制
      if (await authenticateAdmin(pool, request, config)) return true;
      return false;
    },
  });

  const requireLogin = createLoginGuard(pool, config);

  registerSiteRoutes(app);
  registerAccountRoutes(app, { pool });
  registerAdminRoutes(app, { config, pool, fetchImpl, requireLogin });

  app.get('/healthz', async () => ({ status: 'ok' }));
  app.get('/readyz', async () => {
    await pool.query('SELECT 1');
    await storage.ready();
    return { status: 'ready' };
  });

  app.get('/v1/sources', { preHandler: requireLogin }, async () => ({
    sources: [
      {
        name: 'Open English WordNet',
        version: '2025',
        url: 'https://en-word.net/',
        license: 'CC-BY-4.0',
        attribution:
          'Open English WordNet by the Open English WordNet Community.',
        usage:
          '詞義、詞性、同義詞、例句與動詞次分類框架；完整文法課程需另行撰寫與審核。',
      },
    ],
  }));

  app.get('/v1/dictionary/search', { preHandler: requireLogin }, async (request, reply) => {
    const q = typeof request.query?.q === 'string'
      ? request.query.q.trim().slice(0, 100)
      : '';
    if (!q) {
      return reply.code(400).send({
        error: 'invalid_query',
        message: 'q 為必填搜尋字串',
      });
    }
    const requestedPos = request.query?.pos;
    const pos =
      typeof requestedPos === 'string' && POS_VALUES.has(requestedPos)
        ? requestedPos
        : null;
    const limit = parseLimit(request.query?.limit, 20, 100);
    const result = await pool.query(
      `SELECT id, lemma, part_of_speech, definition, examples,
              syntactic_frames, synonyms, source_name, source_version,
              source_url, license_id, attribution
         FROM dictionary_entries
        WHERE lemma ILIKE $1
          AND ($2::text IS NULL OR part_of_speech = $2)
        ORDER BY CASE
                   WHEN lower(lemma) = lower(rtrim($1::text, '%')) THEN 0
                   ELSE 1
                 END,
                 length(lemma), lemma
        LIMIT $3`,
      [`${q}%`, pos, limit],
    );
    return { entries: result.rows, count: result.rowCount };
  });

  app.get('/v1/dictionary/:id', { preHandler: requireLogin }, async (request, reply) => {
    const result = await pool.query(
      `SELECT id, lemma, part_of_speech, definition, examples,
              syntactic_frames, synonyms, source_name, source_version,
              source_url, license_id, attribution
         FROM dictionary_entries WHERE id = $1`,
      [request.params.id],
    );
    if (!result.rows[0]) {
      return reply.code(404).send({ error: 'not_found' });
    }
    return result.rows[0];
  });

  app.get('/v1/audio/voice', { preHandler: requireLogin }, async () => ({
    provider: config.tts.provider,
    voice: config.tts.defaultVoice,
  }));

  app.get('/v1/audio/resolve', { preHandler: requireLogin }, async (request, reply) => {
    const text = validateText(request.query?.text, config.tts.maxTextLength);
    if (!text) {
      return reply.code(400).send({
        error: 'invalid_text',
        message: `text 必須為 1–${config.tts.maxTextLength} 個字元`,
      });
    }
    const voices =
      typeof request.query?.voice === 'string'
        ? [request.query.voice.slice(0, 64)]
        : config.tts.resolveVoices;
    const asset = await findReadyAudioByText(pool, sha256Hex(text), voices);
    if (!asset) {
      return reply.code(404).send({
        error: 'audio_not_found',
        message: '尚未預先產生這段音訊',
      });
    }
    const url =
      config.s3.deliveryMode === 'presigned'
        ? await storage.createDownloadUrl(asset.object_key)
        : null;
    return publicAudio(asset, request, config, url);
  });

  // 批次查詢多段文字是否已有語音，供管理後台「批次產生語音」先掃描、再只對缺少的
  // 文字呼叫 TTS，避免逐筆查詢造成大量請求觸發限流。
  app.post(
    '/v1/audio/resolve-batch',
    { preHandler: requireLogin },
    async (request, reply) => {
      const rawTexts = request.body?.texts;
      if (!Array.isArray(rawTexts) || !rawTexts.length) {
        return reply.code(400).send({
          error: 'invalid_texts',
          message: 'texts 必須為非空陣列',
        });
      }
      if (rawTexts.length > MAX_RESOLVE_BATCH_TEXTS) {
        return reply.code(400).send({
          error: 'invalid_texts',
          message: `texts 一次最多 ${MAX_RESOLVE_BATCH_TEXTS} 筆`,
        });
      }
      const voices =
        typeof request.body?.voice === 'string'
          ? [request.body.voice.slice(0, 64)]
          : config.tts.resolveVoices;

      const textByHash = new Map();
      for (const raw of rawTexts) {
        const text = validateText(raw, config.tts.maxTextLength);
        if (!text) continue;
        textByHash.set(sha256Hex(text), text);
      }
      const readyHashes = await findReadyAudioTextHashes(
        pool,
        [...textByHash.keys()],
        voices,
      );
      const missing = [...textByHash.entries()]
        .filter(([hash]) => !readyHashes.has(hash))
        .map(([, text]) => text);
      return { missing };
    },
  );

  app.get('/v1/audio/:id', { preHandler: requireLogin }, async (request, reply) => {
    const asset = await findAudioById(pool, request.params.id);
    if (!asset || asset.status !== 'ready') {
      return reply.code(404).send({ error: 'not_found' });
    }
    const url =
      config.s3.deliveryMode === 'presigned'
        ? await storage.createDownloadUrl(asset.object_key)
        : null;
    return publicAudio(asset, request, config, url);
  });

  app.get('/v1/audio/:id/file', { preHandler: requireLogin }, async (request, reply) => {
    const asset = await findAudioById(pool, request.params.id);
    if (!asset || asset.status !== 'ready') {
      return reply.code(404).send({ error: 'not_found' });
    }
    const object = await storage.get(asset.object_key);
    reply
      .type(asset.mime_type)
      .header('Content-Length', String(asset.byte_size))
      .header('ETag', `"${asset.sha256}"`)
      .header('Cache-Control', 'public, max-age=31536000, immutable');
    return reply.send(object.Body);
  });

  app.post(
    '/v1/admin/audio/synthesize',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const text = validateText(request.body?.text, config.tts.maxTextLength);
      if (!text) {
        return reply.code(400).send({
          error: 'invalid_text',
          message: `text 必須為 1–${config.tts.maxTextLength} 個字元`,
        });
      }
      const result = await audioService.synthesize({
        text,
        voice:
          typeof request.body?.voice === 'string'
            ? request.body.voice.slice(0, 64)
            : undefined,
        instructions:
          typeof request.body?.instructions === 'string'
            ? request.body.instructions.slice(0, 1000)
            : undefined,
        speed: validateSpeed(request.body?.speed),
      });
      if (result.pending) {
        return reply.code(202).send({
          id: result.asset.id,
          status: 'generating',
        });
      }
      return reply.code(result.generated ? 201 : 200).send({
        ...publicAudio(result.asset, request, config),
        generated: result.generated,
      });
    },
  );

  app.setErrorHandler((error, request, reply) => {
    request.log.error({ err: error }, 'request failed');
    const status = Number.isInteger(error.statusCode)
      ? error.statusCode
      : 500;
    reply.code(status).send({
      error: status >= 500 ? 'internal_error' : 'request_error',
      message:
        status >= 500 && process.env.NODE_ENV === 'production'
          ? '伺服器處理失敗'
          : error.message,
    });
  });

  return app;
}
