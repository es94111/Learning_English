import {
  adminCookie,
  clearAdminCookie,
  createId,
  createOpaqueToken,
  hashToken,
  isSameOrigin,
  normalizeEmail,
  parseCookies,
  secureEqual,
} from './auth.js';
import { computeContentTextHashes } from './content-audio-hash.js';
import { listPublishedContent } from './dictionary-queries.js';
import {
  buildEffectiveTts,
  getTtsSettingsRow,
  validateTtsSettingsUpdate,
} from './tts-settings.js';
import { verifyTurnstileToken } from './turnstile.js';

const ADMIN_SESSION_SECONDS = 12 * 60 * 60;
export const CONTENT_TYPES = new Set(['word', 'grammar', 'sentence']);
export const CONTENT_STATUSES = new Set(['draft', 'published', 'archived']);
export const USER_STATUSES = new Set(['active', 'suspended']);
const CONTENT_AUDIO_STATUSES = new Set(['ready', 'missing']);

// 檢查選用中的 provider 是否具備合成所需設定（對齊 config.js 的啟動驗證），
// 回傳缺漏說明；完整則回傳 null。
function missingProviderRequirement(tts) {
  switch (tts.provider) {
    case 'openai':
      return tts.openai.apiKey
        ? null
        : 'OpenAI 尚未設定 API Key（環境變數與網頁設定皆為空）';
    case 'openai-compatible':
      return tts.openaiCompat.apiKey
        ? null
        : '相容 OpenAI API 尚未設定 API Key（環境變數與網頁設定皆為空）';
    case 'elevenlabs':
      if (!tts.elevenlabs.apiKey) {
        return 'ElevenLabs 尚未設定 API Key（環境變數與網頁設定皆為空）';
      }
      return tts.elevenlabs.voice
        ? null
        : 'ElevenLabs 尚未設定 Voice ID（環境變數與網頁設定皆為空）';
    case 'kokoro':
      return tts.kokoro.voice
        ? null
        : 'Kokoro 尚未設定 Voice（環境變數與網頁設定皆為空）';
    case 'google':
      if (!tts.google.apiKey) {
        return 'Google Cloud TTS 尚未設定 API Key（環境變數與網頁設定皆為空）';
      }
      return tts.google.voice
        ? null
        : 'Google Cloud TTS 尚未設定 Voice（環境變數與網頁設定皆為空）';
    case 'gemini':
      return tts.gemini.apiKey
        ? null
        : 'Gemini TTS 尚未設定 API Key（環境變數與網頁設定皆為空）';
    default:
      return null;
  }
}

export async function authenticateAdmin(pool, request, config) {
  const key = request.headers['x-admin-key'];
  if (
    typeof key === 'string' &&
    secureEqual(key, config.adminApiKey)
  ) {
    return { kind: 'api_key', email: config.admin.email };
  }
  const token = parseCookies(request.headers.cookie).recallloop_admin_session;
  if (!token) return null;
  const result = await pool.query(
    `SELECT id, email FROM admin_sessions
      WHERE token_hash = $1 AND expires_at > now()
      LIMIT 1`,
    [hashToken(token)],
  );
  const session = result.rows[0];
  if (!session || !secureEqual(session.email, config.admin.email)) return null;
  void pool
    .query(`UPDATE admin_sessions SET last_used_at = now() WHERE id = $1`, [
      session.id,
    ])
    .catch(() => {});
  return { kind: 'session', email: session.email, sessionId: session.id };
}

export function verifyAdminCredentials(config, email, password) {
  return (
    secureEqual(email, config.admin.email) &&
    secureEqual(password, config.admin.password)
  );
}

export function cleanString(value, maxLength, fallback = '') {
  return typeof value === 'string'
    ? value.trim().slice(0, maxLength)
    : fallback;
}

export function cleanIdList(value, max = MAX_BATCH_IDS) {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value
        .filter((id) => typeof id === 'string' && id.trim())
        .map((id) => id.trim()),
    ),
  ].slice(0, max);
}

const MAX_ADDITIONAL_EXAMPLES = 20;

function exampleList(value, max = MAX_ADDITIONAL_EXAMPLES) {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => ({
      text: cleanString(entry?.text, 4000),
      translation: cleanString(entry?.translation, 4000),
    }))
    .filter((example) => example.text)
    .slice(0, max);
}

export function contentInput(body = {}) {
  const tags = Array.isArray(body.tags)
    ? body.tags
        .filter((tag) => typeof tag === 'string')
        .map((tag) => tag.trim().slice(0, 40))
        .filter(Boolean)
        .slice(0, 20)
    : cleanString(body.tags, 500)
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean)
        .slice(0, 20);
  return {
    contentType: cleanString(body.contentType, 20),
    title: cleanString(body.title, 160),
    english: cleanString(body.english, 4000),
    chinese: cleanString(body.chinese, 4000),
    partOfSpeech: cleanString(body.partOfSpeech, 80),
    definition: cleanString(body.definition, 4000),
    explanation: cleanString(body.explanation, 8000),
    exampleSentence: cleanString(body.exampleSentence, 4000),
    exampleTranslation: cleanString(body.exampleTranslation, 4000),
    additionalExamples: exampleList(body.additionalExamples),
    difficulty: cleanString(body.difficulty, 40, 'A2-B1') || 'A2-B1',
    tags,
    sourceName:
      cleanString(body.sourceName, 200, 'RecallLoop editorial') ||
      'RecallLoop editorial',
    sourceUrl: cleanString(body.sourceUrl, 1000),
    sourceRecordId: cleanString(body.sourceRecordId, 300),
    licenseId: cleanString(body.licenseId, 120, 'Original') || 'Original',
    attribution: cleanString(body.attribution, 1000, 'RecallLoop') || 'RecallLoop',
    status: cleanString(body.status, 20, 'draft') || 'draft',
  };
}

export function validateContent(input) {
  if (!CONTENT_TYPES.has(input.contentType)) return '內容類型不正確';
  if (!input.title || !input.english) return '標題與英文內容為必填';
  if (!CONTENT_STATUSES.has(input.status)) return '內容狀態不正確';
  return null;
}

function audioSource(provider, voice, model) {
  return provider ? { provider, voice, model } : null;
}

export function publicContent(row) {
  return {
    id: row.id,
    contentType: row.content_type,
    title: row.title,
    english: row.english,
    chinese: row.chinese,
    partOfSpeech: row.part_of_speech,
    definition: row.definition,
    explanation: row.explanation,
    exampleSentence: row.example_sentence,
    exampleTranslation: row.example_translation,
    additionalExamples: row.additional_examples,
    difficulty: row.difficulty,
    tags: row.tags,
    sourceName: row.source_name,
    sourceUrl: row.source_url,
    sourceRecordId: row.source_record_id,
    licenseId: row.license_id,
    attribution: row.attribution,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    // 只有內容清單查詢（見 CONTENT_SELECT_WITH_AUDIO）會帶出這兩個欄位；
    // 新增/更新內容後直接回傳的那筆資料不會有，畫面上仍會透過即時的
    // /v1/audio/resolve 查詢顯示正確狀態。
    englishAudio: audioSource(
      row.english_audio_provider,
      row.english_audio_voice,
      row.english_audio_model,
    ),
    exampleAudio: audioSource(
      row.example_audio_provider,
      row.example_audio_voice,
      row.example_audio_model,
    ),
  };
}

const CONTENT_SELECT = `
  SELECT id, content_type, title, english, chinese, part_of_speech,
         definition, explanation, example_sentence, example_translation,
         additional_examples, difficulty, tags, source_name, source_url,
         source_record_id, license_id, attribution, status, created_at,
         updated_at
    FROM content_items`;

// 內容清單需要同時顯示「單字/例句是否已產生 TTS 語音、來源是哪個 provider」，並支援
// 依此篩選。用 LEFT JOIN LATERAL 依 content_items 上快取的文字雜湊（見
// content-audio-hash.js）去比對 audio_assets.text_hash；不比對 voice,只要該
// 文字有任何一筆「已完成」的語音就算數,避免切換 TTS_PROVIDER 或改語音相關環境
// 變數後,清單誤判成尚未產生。
const CONTENT_AUDIO_JOIN = `
    LEFT JOIN LATERAL (
      SELECT provider, voice, model FROM audio_assets
       WHERE text_hash = ci.english_text_hash AND status = 'ready'
       ORDER BY created_at DESC LIMIT 1
    ) ea ON ci.english_text_hash IS NOT NULL
    LEFT JOIN LATERAL (
      SELECT provider, voice, model FROM audio_assets
       WHERE text_hash = ci.example_text_hash AND status = 'ready'
       ORDER BY created_at DESC LIMIT 1
    ) xa ON ci.example_text_hash IS NOT NULL`;

const CONTENT_SELECT_WITH_AUDIO = `
  SELECT ci.id, ci.content_type, ci.title, ci.english, ci.chinese, ci.part_of_speech,
         ci.definition, ci.explanation, ci.example_sentence, ci.example_translation,
         ci.additional_examples, ci.difficulty, ci.tags, ci.source_name, ci.source_url,
         ci.source_record_id, ci.license_id, ci.attribution, ci.status, ci.created_at,
         ci.updated_at,
         ea.provider AS english_audio_provider, ea.voice AS english_audio_voice,
         ea.model AS english_audio_model,
         xa.provider AS example_audio_provider, xa.voice AS example_audio_voice,
         xa.model AS example_audio_model
    FROM content_items ci
    ${CONTENT_AUDIO_JOIN}`;

// $1=搜尋字串、$2=內容類型、$3=發布狀態、$4=TTS 語音篩選（ready/missing/空字串=不限）。
// 「有語音」要求 english 已就緒，且 exampleSentence 若非空也要就緒；缺一個就算
// 「尚未產生」，與批次產生語音鎖定的欄位（單字/英文內容＋例句）一致。
const CONTENT_AUDIO_WHERE = `
  WHERE ($1 = '' OR ci.title ILIKE $1 OR ci.english ILIKE $1)
    AND ($2 = '' OR ci.content_type = $2)
    AND ($3 = '' OR ci.status = $3)
    AND (
      $4 = ''
      OR ($4 = 'ready' AND ea.provider IS NOT NULL
          AND (ci.example_text_hash IS NULL OR xa.provider IS NOT NULL))
      OR ($4 = 'missing' AND (ea.provider IS NULL
          OR (ci.example_text_hash IS NOT NULL AND xa.provider IS NULL)))
    )`;

const MAX_BATCH_IDS = 500;
const CONTENT_PAGE_SIZE_DEFAULT = 50;
const CONTENT_PAGE_SIZE_MAX = 200;
const CONTENT_EXPORT_PAGE_SIZE = 5000;

export async function insertContentRow(pool, input) {
  const { englishTextHash, exampleTextHash } = computeContentTextHashes(input);
  const result = await pool.query(
    `INSERT INTO content_items (
       id, content_type, title, english, chinese, part_of_speech,
       definition, explanation, example_sentence, example_translation,
       additional_examples, difficulty, tags, source_name, source_url,
       source_record_id, license_id, attribution, status,
       english_text_hash, example_text_hash
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13::jsonb,$14,$15,$16,$17,$18,$19,$20,$21
     )
     RETURNING *`,
    [
      createId(),
      input.contentType,
      input.title,
      input.english,
      input.chinese,
      input.partOfSpeech,
      input.definition,
      input.explanation,
      input.exampleSentence,
      input.exampleTranslation,
      JSON.stringify(input.additionalExamples),
      input.difficulty,
      JSON.stringify(input.tags),
      input.sourceName,
      input.sourceUrl,
      input.sourceRecordId,
      input.licenseId,
      input.attribution,
      input.status,
      englishTextHash,
      exampleTextHash,
    ],
  );
  return result.rows[0];
}

export async function updateContentRow(pool, id, input) {
  const { englishTextHash, exampleTextHash } = computeContentTextHashes(input);
  const result = await pool.query(
    `UPDATE content_items
        SET content_type=$2, title=$3, english=$4, chinese=$5,
            part_of_speech=$6, definition=$7, explanation=$8,
            example_sentence=$9, example_translation=$10,
            additional_examples=$11::jsonb, difficulty=$12,
            tags=$13::jsonb, source_name=$14, source_url=$15,
            source_record_id=$16, license_id=$17, attribution=$18,
            status=$19, english_text_hash=$20, example_text_hash=$21,
            updated_at=now()
      WHERE id=$1
      RETURNING *`,
    [
      id,
      input.contentType,
      input.title,
      input.english,
      input.chinese,
      input.partOfSpeech,
      input.definition,
      input.explanation,
      input.exampleSentence,
      input.exampleTranslation,
      JSON.stringify(input.additionalExamples),
      input.difficulty,
      JSON.stringify(input.tags),
      input.sourceName,
      input.sourceUrl,
      input.sourceRecordId,
      input.licenseId,
      input.attribution,
      input.status,
      englishTextHash,
      exampleTextHash,
    ],
  );
  return result.rows[0];
}

function exportableContent(row) {
  const { id, createdAt, updatedAt, englishAudio, exampleAudio, ...rest } =
    publicContent(row);
  return rest;
}

export async function exportAdminContent(
  pool,
  { q = '', type = '', status = '', offset = 0 } = {},
) {
  const safeOffset = Math.max(0, Number.parseInt(offset, 10) || 0);
  const result = await pool.query(
    `${CONTENT_SELECT}
      WHERE ($1 = '' OR title ILIKE $1 OR english ILIKE $1)
        AND ($2 = '' OR content_type = $2)
        AND ($3 = '' OR status = $3)
      ORDER BY content_type, title
      LIMIT ${CONTENT_EXPORT_PAGE_SIZE} OFFSET $4`,
    [
      q ? `%${q}%` : '',
      CONTENT_TYPES.has(type) ? type : '',
      CONTENT_STATUSES.has(status) ? status : '',
      safeOffset,
    ],
  );
  return {
    items: result.rows.map(exportableContent),
    hasMore: result.rows.length === CONTENT_EXPORT_PAGE_SIZE,
  };
}

// 供批次產生語音的背景 job（tts-batch-job.js）依「已選取項目」讀取內容；
// 回傳 publicContent() 形狀（camelCase），與 buildBatchTtsTasks() 的輸入一致。
export async function findContentItemsByIds(pool, ids) {
  if (!ids.length) return [];
  const result = await pool.query(
    `${CONTENT_SELECT} WHERE id = ANY($1::text[])`,
    [ids],
  );
  return result.rows.map(publicContent);
}

// mode='insert' 略過既有的 contentType+title 相同項目；mode='upsert' 會用
// updateContentRow 完整覆寫該筆內容，呼叫端須自行帶齊欲保留的欄位（例如
// additionalExamples），否則會被清空。比對鍵刻意不用 id，讓
// exportAdminContent 匯出（不含 id）的內容可以直接改完寫回。
export async function importAdminContent(pool, rawItems, mode = 'insert') {
  const typesInBatch = [
    ...new Set(
      rawItems
        .map((item) => cleanString(item?.contentType, 20))
        .filter((type) => CONTENT_TYPES.has(type)),
    ),
  ];
  const existingResult = typesInBatch.length
    ? await pool.query(
        `SELECT id, content_type, lower(title) AS title
           FROM content_items
          WHERE content_type = ANY($1::text[])`,
        [typesInBatch],
      )
    : { rows: [] };
  const existingIdByKey = new Map(
    existingResult.rows.map((row) => [
      `${row.content_type}:${row.title}`,
      row.id,
    ]),
  );

  let created = 0;
  let updated = 0;
  const skippedTitles = [];
  const errors = [];
  for (const [index, rawItem] of rawItems.entries()) {
    const input = contentInput(rawItem);
    const error = validateContent(input);
    if (error) {
      errors.push({ index, title: input.title, message: error });
      continue;
    }
    const key = `${input.contentType}:${input.title.toLowerCase()}`;
    const existingId = existingIdByKey.get(key);
    if (existingId) {
      if (mode === 'upsert') {
        await updateContentRow(pool, existingId, input);
        updated += 1;
      } else {
        skippedTitles.push(input.title);
      }
      continue;
    }
    const row = await insertContentRow(pool, input);
    existingIdByKey.set(key, row.id);
    created += 1;
  }

  return { mode, created, updated, skipped: skippedTitles.length, skippedTitles, errors };
}

export async function getAdminDashboard(pool) {
  const [users, content, backups] = await Promise.all([
    pool.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE status = 'active')::int AS active,
              count(*) FILTER (
                WHERE created_at >= now() - interval '30 days'
              )::int AS new_30_days
         FROM users`,
    ),
    pool.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE status = 'published')::int AS published,
              count(*) FILTER (WHERE status = 'draft')::int AS draft
         FROM content_items`,
    ),
    pool.query(
      `SELECT count(*)::int AS total,
              coalesce(sum(size_bytes), 0)::bigint AS bytes
         FROM user_backups`,
    ),
  ]);
  return {
    users: users.rows[0],
    content: content.rows[0],
    backups: backups.rows[0],
  };
}

export async function listAdminUsers(pool, { q = '', status = '' } = {}) {
  const result = await pool.query(
    `SELECT u.id, u.email, u.display_name, u.status, u.created_at,
            u.updated_at, u.last_login_at,
            b.revision AS backup_revision,
            b.size_bytes AS backup_size_bytes,
            b.server_updated_at AS backup_updated_at
       FROM users u
       LEFT JOIN user_backups b ON b.user_id = u.id
      WHERE ($1 = '' OR u.email ILIKE $1 OR u.display_name ILIKE $1)
        AND ($2 = '' OR u.status = $2)
      ORDER BY u.created_at DESC
      LIMIT 200`,
    [q ? `%${q}%` : '', USER_STATUSES.has(status) ? status : ''],
  );
  return {
    users: result.rows.map((row) => ({
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lastLoginAt: row.last_login_at,
      backup: row.backup_revision
        ? {
            revision: row.backup_revision,
            sizeBytes: row.backup_size_bytes,
            updatedAt: row.backup_updated_at,
          }
        : null,
    })),
  };
}

export async function setUserStatus(pool, { ids, status }) {
  if (!ids.length) {
    return { error: 'invalid_ids', message: '請至少選擇一位使用者' };
  }
  if (!USER_STATUSES.has(status)) {
    return { error: 'invalid_status', message: '使用者狀態不正確' };
  }
  const result = await pool.query(
    `UPDATE users SET status = $1, updated_at = now()
      WHERE id = ANY($2::text[])
      RETURNING id`,
    [status, ids],
  );
  const updatedIds = result.rows.map((row) => row.id);
  if (status === 'suspended' && updatedIds.length) {
    await pool.query(`DELETE FROM user_sessions WHERE user_id = ANY($1::text[])`, [
      updatedIds,
    ]);
  }
  return { updated: result.rowCount, ids: updatedIds };
}

export async function listAdminContent(
  pool,
  { q = '', type = '', status = '', audio = '', page = 1, pageSize = CONTENT_PAGE_SIZE_DEFAULT } = {},
) {
  const safePageSize = Math.min(CONTENT_PAGE_SIZE_MAX, Math.max(1, pageSize || CONTENT_PAGE_SIZE_DEFAULT));
  const whereParams = [
    q ? `%${q}%` : '',
    CONTENT_TYPES.has(type) ? type : '',
    CONTENT_STATUSES.has(status) ? status : '',
    CONTENT_AUDIO_STATUSES.has(audio) ? audio : '',
  ];
  const countResult = await pool.query(
    `SELECT count(*)::int AS total
       FROM content_items ci
       ${CONTENT_AUDIO_JOIN}
       ${CONTENT_AUDIO_WHERE}`,
    whereParams,
  );
  const total = countResult.rows[0].total;
  const totalPages = Math.max(1, Math.ceil(total / safePageSize));
  const safePage = Math.min(Math.max(1, page || 1), totalPages);
  const offset = (safePage - 1) * safePageSize;
  const result = await pool.query(
    `${CONTENT_SELECT_WITH_AUDIO}
      ${CONTENT_AUDIO_WHERE}
      ORDER BY ci.updated_at DESC
      LIMIT $5 OFFSET $6`,
    [...whereParams, safePageSize, offset],
  );
  return {
    items: result.rows.map(publicContent),
    page: safePage,
    pageSize: safePageSize,
    total,
    totalPages,
  };
}

export async function setContentStatus(pool, { ids, status }) {
  if (!ids.length) {
    return { error: 'invalid_ids', message: '請至少選擇一筆內容' };
  }
  if (!CONTENT_STATUSES.has(status)) {
    return { error: 'invalid_status', message: '內容狀態不正確' };
  }
  const result = await pool.query(
    `UPDATE content_items SET status = $1, updated_at = now()
      WHERE id = ANY($2::text[])
      RETURNING id`,
    [status, ids],
  );
  return { updated: result.rowCount, ids: result.rows.map((row) => row.id) };
}

export async function deleteContentById(pool, id) {
  const result = await pool.query(
    `DELETE FROM content_items WHERE id = $1 RETURNING id`,
    [id],
  );
  return result.rows[0] ?? null;
}

export function registerAdminRoutes(
  app,
  { config, pool, fetchImpl = fetch, requireLogin, ttsManager },
) {
  app.decorateRequest('adminAuth', null);

  app.addHook('preHandler', async (request, reply) => {
    if (
      !request.url.startsWith('/v1/admin/') ||
      request.url.startsWith('/v1/admin/auth/login')
    ) {
      return;
    }
    const principal = await authenticateAdmin(pool, request, config);
    if (!principal) {
      return reply.code(401).send({
        error: 'unauthorized',
        message: '請先以管理員身分登入',
      });
    }
    if (
      principal.kind === 'session' &&
      !['GET', 'HEAD', 'OPTIONS'].includes(request.method) &&
      !isSameOrigin(request)
    ) {
      return reply.code(403).send({
        error: 'invalid_origin',
        message: '無法驗證操作來源',
      });
    }
    request.adminAuth = principal;
  });

  app.post(
    '/v1/admin/auth/login',
    { config: { rateLimit: { max: 6, timeWindow: '10 minutes' } } },
    async (request, reply) => {
      if (config.turnstile.secret) {
        const verified = await verifyTurnstileToken({
          secret: config.turnstile.secret,
          token: request.body?.['cf-turnstile-response'],
          remoteip: request.ip,
          fetchImpl,
        });
        if (!verified) {
          return reply.code(403).send({
            error: 'turnstile_failed',
            message: '請完成機器人驗證後再試一次',
          });
        }
      }
      const email = normalizeEmail(request.body?.email);
      const password =
        typeof request.body?.password === 'string' ? request.body.password : '';
      if (!verifyAdminCredentials(config, email, password)) {
        return reply.code(401).send({
          error: 'invalid_credentials',
          message: '管理員 Email 或密碼不正確',
        });
      }
      const token = createOpaqueToken();
      await pool.query(
        `INSERT INTO admin_sessions (id, email, token_hash, expires_at)
         VALUES ($1, $2, $3, now() + ($4 * interval '1 second'))`,
        [
          createId(),
          config.admin.email,
          hashToken(token),
          ADMIN_SESSION_SECONDS,
        ],
      );
      reply.header(
        'Set-Cookie',
        adminCookie(token, request, ADMIN_SESSION_SECONDS),
      );
      return {
        admin: { email: config.admin.email },
        expiresIn: ADMIN_SESSION_SECONDS,
      };
    },
  );

  app.post('/v1/admin/auth/logout', async (request, reply) => {
    if (request.adminAuth?.sessionId) {
      await pool.query(`DELETE FROM admin_sessions WHERE id = $1`, [
        request.adminAuth.sessionId,
      ]);
    }
    reply.header('Set-Cookie', clearAdminCookie(request));
    return reply.code(204).send();
  });

  app.get('/v1/admin/session', async (request) => ({
    admin: { email: request.adminAuth.email },
  }));

  app.get('/v1/admin/dashboard', async () => getAdminDashboard(pool));

  app.get('/v1/admin/settings', async () => {
    const result = await pool.query(
      `SELECT registration_enabled, login_enabled, updated_at
         FROM app_controls WHERE singleton = TRUE`,
    );
    const row = result.rows[0];
    return {
      registrationEnabled: row.registration_enabled,
      loginEnabled: row.login_enabled,
      updatedAt: row.updated_at,
    };
  });

  app.patch('/v1/admin/settings', async (request, reply) => {
    const registrationEnabled = request.body?.registrationEnabled;
    const loginEnabled = request.body?.loginEnabled;
    if (
      typeof registrationEnabled !== 'boolean' ||
      typeof loginEnabled !== 'boolean'
    ) {
      return reply.code(400).send({
        error: 'invalid_settings',
        message: '登入與註冊設定必須是布林值',
      });
    }
    const result = await pool.query(
      `UPDATE app_controls
          SET registration_enabled = $1, login_enabled = $2, updated_at = now()
        WHERE singleton = TRUE
        RETURNING registration_enabled, login_enabled, updated_at`,
      [registrationEnabled, loginEnabled],
    );
    const row = result.rows[0];
    return {
      registrationEnabled: row.registration_enabled,
      loginEnabled: row.login_enabled,
      updatedAt: row.updated_at,
    };
  });

  // TTS 設定：管理員可在網頁指定使用哪個 provider、設定 API key／模型／音色
  // （kokoro 另可設定 base URL）。留空的欄位一律沿用環境變數，API key 只回傳
  // 遮罩提示、不回傳完整金鑰。
  app.get('/v1/admin/tts-settings', async () => ttsManager.publicSettings());

  app.patch('/v1/admin/tts-settings', async (request, reply) => {
    let update;
    try {
      update = validateTtsSettingsUpdate(request.body);
    } catch (error) {
      return reply.code(400).send({
        error: 'invalid_tts_settings',
        message: error.message,
      });
    }
    // 先以「目前 DB 值 + 本次變更」合併預覽，驗證選用中的 provider 設定
    // 完整後才寫入，避免儲存到一半才發現缺金鑰/音色。
    const currentRow = (await getTtsSettingsRow(pool)) ?? {};
    const previewRow = { ...currentRow, provider: update.provider };
    update.columns.forEach((column, index) => {
      previewRow[column] = update.values[index];
    });
    const missing = missingProviderRequirement(
      buildEffectiveTts(config.tts, previewRow),
    );
    if (missing) {
      return reply.code(400).send({
        error: 'incomplete_tts_settings',
        message: missing,
      });
    }
    const setClauses = ['provider = $1'];
    const values = [update.provider];
    for (const [index, column] of update.columns.entries()) {
      setClauses.push(`${column} = $${index + 2}`);
      values.push(update.values[index]);
    }
    setClauses.push('updated_at = now()');
    await pool.query(
      `UPDATE tts_settings SET ${setClauses.join(', ')}
        WHERE singleton = TRUE`,
      values,
    );
    // 讓合成請求立即改用新設定（provider 快取重建）。
    await ttsManager.reload();
    return ttsManager.publicSettings();
  });

  app.get('/v1/admin/users', async (request) => {
    const q = cleanString(request.query?.q, 120);
    const status = cleanString(request.query?.status, 20);
    return listAdminUsers(pool, { q, status });
  });

  app.patch('/v1/admin/users/status', async (request, reply) => {
    const ids = cleanIdList(request.body?.ids);
    const status = cleanString(request.body?.status, 20);
    const result = await setUserStatus(pool, { ids, status });
    if (result.error) {
      return reply.code(400).send(result);
    }
    return result;
  });

  app.patch('/v1/admin/users/:id', async (request, reply) => {
    const status = cleanString(request.body?.status, 20);
    if (!USER_STATUSES.has(status)) {
      return reply.code(400).send({
        error: 'invalid_status',
        message: '使用者狀態不正確',
      });
    }
    const result = await pool.query(
      `UPDATE users SET status = $2, updated_at = now()
        WHERE id = $1
        RETURNING id, email, display_name, status, created_at, updated_at,
                  last_login_at`,
      [request.params.id, status],
    );
    if (!result.rows[0]) {
      return reply.code(404).send({ error: 'not_found' });
    }
    if (status === 'suspended') {
      await pool.query(`DELETE FROM user_sessions WHERE user_id = $1`, [
        request.params.id,
      ]);
    }
    return { user: result.rows[0] };
  });

  app.post('/v1/admin/users/:id/revoke-sessions', async (request) => {
    const result = await pool.query(
      `DELETE FROM user_sessions WHERE user_id = $1`,
      [request.params.id],
    );
    return { revoked: result.rowCount };
  });

  app.delete('/v1/admin/users/:id', async (request, reply) => {
    const result = await pool.query(
      `DELETE FROM users WHERE id = $1 RETURNING id, email`,
      [request.params.id],
    );
    if (!result.rows[0]) {
      return reply.code(404).send({ error: 'not_found' });
    }
    return reply.code(204).send();
  });

  app.get('/v1/admin/content', async (request) => {
    const q = cleanString(request.query?.q, 120);
    const type = cleanString(request.query?.type, 20);
    const status = cleanString(request.query?.status, 20);
    const audio = cleanString(request.query?.audio, 20);
    const page = Math.max(1, Number.parseInt(request.query?.page, 10) || 1);
    const pageSize = Math.min(
      CONTENT_PAGE_SIZE_MAX,
      Math.max(
        1,
        Number.parseInt(request.query?.pageSize, 10) || CONTENT_PAGE_SIZE_DEFAULT,
      ),
    );
    return listAdminContent(pool, { q, type, status, audio, page, pageSize });
  });

  app.patch('/v1/admin/content/status', async (request, reply) => {
    const ids = cleanIdList(request.body?.ids);
    const status = cleanString(request.body?.status, 20);
    const result = await setContentStatus(pool, { ids, status });
    if (result.error) {
      return reply.code(400).send(result);
    }
    return result;
  });

  // 依目前搜尋/篩選條件一次更新所有符合內容的狀態（不受 500 筆 id 上限與分頁影響）。
  // 與內容清單、下載 JSON 的篩選範圍一致,供「一鍵全部設為已發布」使用。
  app.patch('/v1/admin/content/status/all', async (request, reply) => {
    const status = cleanString(request.body?.status, 20);
    if (!CONTENT_STATUSES.has(status)) {
      return reply.code(400).send({
        error: 'invalid_status',
        message: '內容狀態不正確',
      });
    }
    const q = cleanString(request.body?.q, 120);
    const type = cleanString(request.body?.type, 20);
    const currentStatus = cleanString(request.body?.status_filter, 20);
    const where = `WHERE ($1 = '' OR title ILIKE $1 OR english ILIKE $1)
          AND ($2 = '' OR content_type = $2)
          AND ($3 = '' OR status = $3)`;
    const whereParams = [
      q ? `%${q}%` : '',
      CONTENT_TYPES.has(type) ? type : '',
      CONTENT_STATUSES.has(currentStatus) ? currentStatus : '',
    ];
    const result = await pool.query(
      `UPDATE content_items SET status = $4, updated_at = now()
        ${where}
        RETURNING id`,
      [...whereParams, status],
    );
    return {
      updated: result.rowCount,
      ids: result.rows.map((row) => row.id),
    };
  });

  app.post('/v1/admin/content', async (request, reply) => {
    const input = contentInput(request.body);
    const error = validateContent(input);
    if (error) {
      return reply.code(400).send({
        error: 'invalid_content',
        message: error,
      });
    }
    const row = await insertContentRow(pool, input);
    return reply.code(201).send({ item: publicContent(row) });
  });

  app.post(
    '/v1/admin/content/import',
    { bodyLimit: 50 * 1024 * 1024 },
    async (request, reply) => {
    const body = request.body;
    const mode = request.query?.mode === 'upsert' ? 'upsert' : 'insert';
    const rawItems = Array.isArray(body)
      ? body
      : Array.isArray(body?.items)
        ? body.items
        : null;
    if (!rawItems) {
      return reply.code(400).send({
        error: 'invalid_import',
        message: '請提供內容項目的 JSON 陣列',
      });
    }
    if (rawItems.length === 0) {
      return reply.code(400).send({
        error: 'invalid_import',
        message: 'JSON 陣列中沒有任何內容',
      });
    }

    const result = await importAdminContent(pool, rawItems, mode);
    return reply.code(201).send(result);
  });

  app.get('/v1/admin/content/export', async (request) => {
    return exportAdminContent(pool, {
      q: cleanString(request.query?.q, 120),
      type: cleanString(request.query?.type, 20),
      status: cleanString(request.query?.status, 20),
      offset: request.query?.offset,
    });
  });

  app.put('/v1/admin/content/:id', async (request, reply) => {
    const input = contentInput(request.body);
    const error = validateContent(input);
    if (error) {
      return reply.code(400).send({
        error: 'invalid_content',
        message: error,
      });
    }
    const row = await updateContentRow(pool, request.params.id, input);
    if (!row) {
      return reply.code(404).send({ error: 'not_found' });
    }
    return { item: publicContent(row) };
  });

  app.delete('/v1/admin/content/:id', async (request, reply) => {
    const deleted = await deleteContentById(pool, request.params.id);
    if (!deleted) {
      return reply.code(404).send({ error: 'not_found' });
    }
    return reply.code(204).send();
  });

  app.get('/v1/admin/dictionary/suggest', async (request, reply) => {
    const q = cleanString(request.query?.q, 100);
    if (!q) {
      return reply.code(400).send({
        error: 'invalid_query',
        message: '請輸入要查詢的英文單字',
      });
    }
    const result = await pool.query(
      `SELECT id, lemma, part_of_speech, definition, examples,
              syntactic_frames, synonyms, source_name, source_version,
              source_url, license_id, attribution
         FROM dictionary_entries
        WHERE lemma ILIKE $1
        ORDER BY CASE WHEN lower(lemma) = lower($2) THEN 0 ELSE 1 END,
                 length(lemma), lemma
        LIMIT 12`,
      [`${q}%`, q],
    );
    return { entries: result.rows };
  });

  app.get('/v1/content', { preHandler: requireLogin }, async (request) => {
    const type = cleanString(request.query?.type, 20);
    const limit = Math.min(
      1000,
      Math.max(1, Number.parseInt(request.query?.limit, 10) || 500),
    );
    const offset = Math.max(0, Number.parseInt(request.query?.offset, 10) || 0);
    const rows = await listPublishedContent(pool, { type, limit, offset });
    return { items: rows.map(publicContent), hasMore: rows.length === limit };
  });
}
