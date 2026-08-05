import cors from '@fastify/cors';
import formbody from '@fastify/formbody';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify from 'fastify';

import { authenticateUser, registerAccountRoutes } from './account-routes.js';
import {
  authenticateAdmin,
  cleanIdList,
  cleanString,
  CONTENT_STATUSES,
  CONTENT_TYPES,
  registerAdminRoutes,
} from './admin-routes.js';
import { normalizeSpeechText, sha256Hex } from './audio-key.js';
import { AudioService } from './audio-service.js';
import {
  deleteAudioAssetsByTextHash,
  deleteAllAudioAssets,
  findAudioById,
  findReadyAudioByText,
  findReadyAudioTextHashes,
  listAllAudioObjectKeys,
} from './db.js';
import { createTtsBatchJobRunner } from './tts-batch-job.js';
import { publicTtsSettings } from './tts-settings.js';
import {
  getDictionaryEntryById,
  normalizePos,
  parseLimit,
  searchDictionaryEntries,
  SOURCES,
} from './dictionary-queries.js';
import { registerMcpRoutes } from './mcp/routes.js';
import { registerOAuthRoutes } from './mcp/oauth-routes.js';
import { registerSiteRoutes } from './site-routes.js';

const MAX_RESOLVE_BATCH_TEXTS = 500;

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

export async function buildApp({
  config,
  pool,
  storage,
  ttsProvider,
  ttsManager,
  fetchImpl = fetch,
  cimdFetch,
}) {
  const app = Fastify({
    logger: { level: config.logLevel },
    trustProxy: config.trustProxy,
    bodyLimit: 6 * 1024 * 1024,
  });
  let manager;
  if (ttsManager) {
    manager = ttsManager;
  } else {
    // 測試直接傳 ttsProvider 時的靜態 fallback，行為等同過去的固定 provider。
    manager = {
      resolve: async () => ({ tts: config.tts, provider: ttsProvider }),
      reload: async () => manager.resolve(),
      publicSettings: async () => publicTtsSettings(config.tts, null),
    };
  }
  const audioService = new AudioService({
    config,
    pool,
    storage,
    provider: ttsProvider,
    // 正式啟動(index.js)傳 ttsManager，讓管理後台改的 TTS 設定即時生效。
    ttsManager: manager,
  });
  const ttsBatchJobRunner = createTtsBatchJobRunner({ pool, audioService });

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
  // The /oauth/authorize consent screen is a plain HTML <form method="post">
  // (no enctype set), so browsers submit it as
  // application/x-www-form-urlencoded — Fastify only parses JSON by
  // default.
  await app.register(formbody);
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
  registerAdminRoutes(app, {
    config,
    pool,
    fetchImpl,
    requireLogin,
    ttsManager: manager,
  });

  // MCP (Model Context Protocol) 需要一個穩定、不受請求 Host 標頭影響的
  // issuer/resource 識別碼，因此只在設定了 PUBLIC_BASE_URL 時才註冊；本機
  // 開發若未設定，其餘功能不受影響。
  if (config.publicBaseUrl) {
    registerOAuthRoutes(app, { config, pool, cimdFetch });
    registerMcpRoutes(app, { config, pool });
  } else {
    app.log.warn(
      'PUBLIC_BASE_URL not set — skipping MCP OAuth/tool routes',
    );
  }

  app.get('/healthz', async () => ({ status: 'ok' }));
  app.get('/readyz', async () => {
    await pool.query('SELECT 1');
    await storage.ready();
    return { status: 'ready' };
  });

  app.get('/v1/sources', { preHandler: requireLogin }, async () => ({
    sources: SOURCES,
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
    const pos = normalizePos(request.query?.pos);
    const limit = parseLimit(request.query?.limit, 20, 100);
    return searchDictionaryEntries(pool, { q, pos, limit });
  });

  app.get('/v1/dictionary/:id', { preHandler: requireLogin }, async (request, reply) => {
    const entry = await getDictionaryEntryById(pool, request.params.id);
    if (!entry) {
      return reply.code(404).send({ error: 'not_found' });
    }
    return entry;
  });

  app.get('/v1/audio/voice', { preHandler: requireLogin }, async () => {
    const { tts } = await manager.resolve();
    return {
      provider: tts.provider,
      voice: tts.defaultVoice,
    };
  });

  app.get('/v1/audio/resolve', { preHandler: requireLogin }, async (request, reply) => {
    const text = validateText(request.query?.text, config.tts.maxTextLength);
    if (!text) {
      return reply.code(400).send({
        error: 'invalid_text',
        message: `text 必須為 1–${config.tts.maxTextLength} 個字元`,
      });
    }
    const asset = await findReadyAudioByText(pool, sha256Hex(text));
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
      const textByHash = new Map();
      for (const raw of rawTexts) {
        const text = validateText(raw, config.tts.maxTextLength);
        if (!text) continue;
        textByHash.set(sha256Hex(text), text);
      }
      const readyHashes = await findReadyAudioTextHashes(
        pool,
        [...textByHash.keys()],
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

  app.delete('/v1/admin/audio', async (request, reply) => {
    const text = validateText(request.query?.text, config.tts.maxTextLength);
    if (!text) {
      return reply.code(400).send({
        error: 'invalid_text',
        message: `text 必須為 1–${config.tts.maxTextLength} 個字元`,
      });
    }
    const removed = await deleteAudioAssetsByTextHash(pool, sha256Hex(text));
    if (!removed.length) {
      return reply.code(404).send({
        error: 'audio_not_found',
        message: '尚未產生過這段語音',
      });
    }
    await Promise.all(
      removed.map((row) =>
        storage.delete(row.object_key).catch((error) => {
          request.log.warn(
            { err: error, objectKey: row.object_key },
            'failed to delete audio object from storage',
          );
        }),
      ),
    );
    return reply.code(204).send();
  });

  // 一鍵全部清除語音：先列出所有 object_key 供刪除 S3 物件，再刪除全部
  // audio_assets 列，讓整站回到「未產生語音」狀態（可重新批次產生）。
  app.delete('/v1/admin/audio/all', async (request, reply) => {
    const objectKeys = await listAllAudioObjectKeys(pool);
    const deleted = await deleteAllAudioAssets(pool);
    await Promise.all(
      objectKeys.map((objectKey) =>
        storage.delete(objectKey).catch((error) => {
          request.log.warn(
            { err: error, objectKey },
            'failed to delete audio object from storage',
          );
        }),
      ),
    );
    return { deleted: deleted.length };
  });

  // 批次產生語音改為在 server 背景執行（見 tts-batch-job.js），前端只負責建立
  // job 與輪詢進度，離開頁面或關閉分頁後 job 仍會在伺服器上繼續跑。同一時間
  // 只允許一個 job 執行，避免多個管理後台分頁各自觸發重複批次。
  app.post('/v1/admin/audio/batch-jobs', async (request, reply) => {
    const scope = request.body?.scope === 'selected' ? 'selected' : 'filter';
    let ids = [];
    if (scope === 'selected') {
      ids = cleanIdList(request.body?.ids);
      if (!ids.length) {
        return reply.code(400).send({
          error: 'invalid_ids',
          message: 'ids 必須為非空陣列',
        });
      }
    }
    const q = cleanString(request.body?.q, 120);
    const type = cleanString(request.body?.type, 20);
    const status = cleanString(request.body?.status, 20);
    // 使用者指定的語音任務上限；無效或 ≤0 視為不限制（處理全部）。
    const rawLimit = request.body?.limit;
    const limit =
      Number.isInteger(rawLimit) && rawLimit > 0
        ? Math.min(rawLimit, 100_000)
        : null;
    const { conflict, job } = await ttsBatchJobRunner.start({
      scope,
      ids,
      q,
      type: CONTENT_TYPES.has(type) ? type : '',
      status: CONTENT_STATUSES.has(status) ? status : '',
      limit,
      createdBy: request.adminAuth?.email ?? null,
    });
    return reply.code(conflict ? 409 : 202).send({ job });
  });

  app.get('/v1/admin/audio/batch-jobs/current', async () => ({
    job: await ttsBatchJobRunner.getCurrent(),
  }));

  app.post('/v1/admin/audio/batch-jobs/:id/cancel', async (request, reply) => {
    const job = await ttsBatchJobRunner.cancel(request.params.id);
    if (!job) {
      return reply.code(404).send({ error: 'not_found' });
    }
    return { job };
  });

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
