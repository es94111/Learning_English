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
import { verifyTurnstileToken } from './turnstile.js';

const ADMIN_SESSION_SECONDS = 12 * 60 * 60;
const CONTENT_TYPES = new Set(['word', 'grammar', 'sentence']);
const CONTENT_STATUSES = new Set(['draft', 'published', 'archived']);
const USER_STATUSES = new Set(['active', 'suspended']);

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

function cleanString(value, maxLength, fallback = '') {
  return typeof value === 'string'
    ? value.trim().slice(0, maxLength)
    : fallback;
}

function cleanIdList(value, max = MAX_BATCH_IDS) {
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

function contentInput(body = {}) {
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

function validateContent(input) {
  if (!CONTENT_TYPES.has(input.contentType)) return '內容類型不正確';
  if (!input.title || !input.english) return '標題與英文內容為必填';
  if (!CONTENT_STATUSES.has(input.status)) return '內容狀態不正確';
  return null;
}

function publicContent(row) {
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
  };
}

const CONTENT_SELECT = `
  SELECT id, content_type, title, english, chinese, part_of_speech,
         definition, explanation, example_sentence, example_translation,
         additional_examples, difficulty, tags, source_name, source_url,
         source_record_id, license_id, attribution, status, created_at,
         updated_at
    FROM content_items`;

const MAX_BATCH_IDS = 500;
const CONTENT_PAGE_SIZE_DEFAULT = 50;
const CONTENT_PAGE_SIZE_MAX = 200;
const CONTENT_EXPORT_PAGE_SIZE = 5000;

async function insertContentRow(pool, input) {
  const result = await pool.query(
    `INSERT INTO content_items (
       id, content_type, title, english, chinese, part_of_speech,
       definition, explanation, example_sentence, example_translation,
       additional_examples, difficulty, tags, source_name, source_url,
       source_record_id, license_id, attribution, status
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13::jsonb,$14,$15,$16,$17,$18,$19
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
    ],
  );
  return result.rows[0];
}

async function updateContentRow(pool, id, input) {
  const result = await pool.query(
    `UPDATE content_items
        SET content_type=$2, title=$3, english=$4, chinese=$5,
            part_of_speech=$6, definition=$7, explanation=$8,
            example_sentence=$9, example_translation=$10,
            additional_examples=$11::jsonb, difficulty=$12,
            tags=$13::jsonb, source_name=$14, source_url=$15,
            source_record_id=$16, license_id=$17, attribution=$18,
            status=$19, updated_at=now()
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
    ],
  );
  return result.rows[0];
}

function exportableContent(row) {
  const { id, createdAt, updatedAt, ...rest } = publicContent(row);
  return rest;
}

export function registerAdminRoutes(
  app,
  { config, pool, fetchImpl = fetch, requireLogin },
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
      if (
        !secureEqual(email, config.admin.email) ||
        !secureEqual(password, config.admin.password)
      ) {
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

  app.get('/v1/admin/dashboard', async () => {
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
  });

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

  app.get('/v1/admin/users', async (request) => {
    const q = cleanString(request.query?.q, 120);
    const status = cleanString(request.query?.status, 20);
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
  });

  app.patch('/v1/admin/users/status', async (request, reply) => {
    const ids = cleanIdList(request.body?.ids);
    const status = cleanString(request.body?.status, 20);
    if (!ids.length) {
      return reply.code(400).send({
        error: 'invalid_ids',
        message: '請至少選擇一位使用者',
      });
    }
    if (!USER_STATUSES.has(status)) {
      return reply.code(400).send({
        error: 'invalid_status',
        message: '使用者狀態不正確',
      });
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
    const page = Math.max(1, Number.parseInt(request.query?.page, 10) || 1);
    const pageSize = Math.min(
      CONTENT_PAGE_SIZE_MAX,
      Math.max(
        1,
        Number.parseInt(request.query?.pageSize, 10) || CONTENT_PAGE_SIZE_DEFAULT,
      ),
    );
    const where = `WHERE ($1 = '' OR title ILIKE $1 OR english ILIKE $1)
          AND ($2 = '' OR content_type = $2)
          AND ($3 = '' OR status = $3)`;
    const whereParams = [
      q ? `%${q}%` : '',
      CONTENT_TYPES.has(type) ? type : '',
      CONTENT_STATUSES.has(status) ? status : '',
    ];
    const countResult = await pool.query(
      `SELECT count(*)::int AS total FROM content_items ${where}`,
      whereParams,
    );
    const total = countResult.rows[0].total;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * pageSize;
    const result = await pool.query(
      `${CONTENT_SELECT}
        ${where}
        ORDER BY updated_at DESC
        LIMIT $4 OFFSET $5`,
      [...whereParams, pageSize, offset],
    );
    return {
      items: result.rows.map(publicContent),
      page: safePage,
      pageSize,
      total,
      totalPages,
    };
  });

  app.patch('/v1/admin/content/status', async (request, reply) => {
    const ids = cleanIdList(request.body?.ids);
    const status = cleanString(request.body?.status, 20);
    if (!ids.length) {
      return reply.code(400).send({
        error: 'invalid_ids',
        message: '請至少選擇一筆內容',
      });
    }
    if (!CONTENT_STATUSES.has(status)) {
      return reply.code(400).send({
        error: 'invalid_status',
        message: '內容狀態不正確',
      });
    }
    const result = await pool.query(
      `UPDATE content_items SET status = $1, updated_at = now()
        WHERE id = ANY($2::text[])
        RETURNING id`,
      [status, ids],
    );
    return { updated: result.rowCount, ids: result.rows.map((row) => row.id) };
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

    return reply.code(201).send({
      mode,
      created,
      updated,
      skipped: skippedTitles.length,
      skippedTitles,
      errors,
    });
  });

  app.get('/v1/admin/content/export', async (request) => {
    const q = cleanString(request.query?.q, 120);
    const type = cleanString(request.query?.type, 20);
    const status = cleanString(request.query?.status, 20);
    const offset = Math.max(0, Number.parseInt(request.query?.offset, 10) || 0);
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
        offset,
      ],
    );
    return {
      items: result.rows.map(exportableContent),
      hasMore: result.rows.length === CONTENT_EXPORT_PAGE_SIZE,
    };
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
    const result = await pool.query(
      `DELETE FROM content_items WHERE id = $1 RETURNING id`,
      [request.params.id],
    );
    if (!result.rows[0]) {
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
    const result = await pool.query(
      `${CONTENT_SELECT}
        WHERE status = 'published'
          AND ($1 = '' OR content_type = $1)
        ORDER BY updated_at DESC
        LIMIT 500`,
      [CONTENT_TYPES.has(type) ? type : ''],
    );
    return { items: result.rows.map(publicContent) };
  });
}
