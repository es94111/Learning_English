import {
  bearerToken,
  createId,
  createOpaqueToken,
  hashPassword,
  hashToken,
  isValidEmail,
  normalizeEmail,
  validatePassword,
  verifyPassword,
} from './auth.js';
import { createHash } from 'node:crypto';

const USER_SESSION_SECONDS = 30 * 24 * 60 * 60;
const MAX_BACKUP_BYTES = 5 * 1024 * 1024;

function publicUser(row) {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    status: row.status,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}

async function accessControls(pool) {
  const result = await pool.query(
    `SELECT registration_enabled, login_enabled
       FROM app_controls WHERE singleton = TRUE`,
  );
  return (
    result.rows[0] ?? {
      registration_enabled: true,
      login_enabled: true,
    }
  );
}

async function issueUserSession(pool, userId) {
  const token = createOpaqueToken();
  await pool.query(
    `INSERT INTO user_sessions (id, user_id, token_hash, expires_at)
     VALUES ($1, $2, $3, now() + ($4 * interval '1 second'))`,
    [createId(), userId, hashToken(token), USER_SESSION_SECONDS],
  );
  return token;
}

export async function verifyUserCredentials(pool, email, password) {
  const result = await pool.query(
    `SELECT id, email, display_name, password_hash, status, created_at,
            last_login_at
       FROM users WHERE email = $1 LIMIT 1`,
    [normalizeEmail(email)],
  );
  const user = result.rows[0];
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    return null;
  }
  return user;
}

export async function authenticateUser(pool, request) {
  const token = bearerToken(request);
  if (!token) return null;
  const result = await pool.query(
    `SELECT u.id, u.email, u.display_name, u.status, u.created_at,
            u.last_login_at, s.id AS session_id
       FROM user_sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1
        AND s.expires_at > now()
        AND u.status = 'active'
      LIMIT 1`,
    [hashToken(token)],
  );
  const user = result.rows[0] ?? null;
  if (user) {
    void pool
      .query(
        `UPDATE user_sessions SET last_used_at = now() WHERE id = $1`,
        [user.session_id],
      )
      .catch(() => {});
  }
  return user;
}

export function registerAccountRoutes(app, { pool }) {
  app.get('/v1/app/config', async () => {
    const controls = await accessControls(pool);
    return {
      registrationEnabled: controls.registration_enabled,
      loginEnabled: controls.login_enabled,
      syncEnabled: true,
      maxBackupBytes: MAX_BACKUP_BYTES,
    };
  });

  app.post(
    '/v1/auth/register',
    { config: { rateLimit: { max: 8, timeWindow: '10 minutes' } } },
    async (request, reply) => {
      const controls = await accessControls(pool);
      if (!controls.registration_enabled) {
        return reply.code(403).send({
          error: 'registration_disabled',
          message: '目前暫停新帳號註冊',
        });
      }
      const email = normalizeEmail(request.body?.email);
      const displayName =
        typeof request.body?.displayName === 'string'
          ? request.body.displayName.trim().slice(0, 80)
          : '';
      const passwordError = validatePassword(request.body?.password);
      if (!isValidEmail(email) || !displayName || passwordError) {
        return reply.code(400).send({
          error: 'invalid_registration',
          message:
            passwordError ||
            (!displayName ? '請輸入顯示名稱' : '請輸入有效的 Email'),
        });
      }
      const id = createId();
      try {
        const result = await pool.query(
          `INSERT INTO users (id, email, display_name, password_hash)
           VALUES ($1, $2, $3, $4)
           RETURNING id, email, display_name, status, created_at, last_login_at`,
          [id, email, displayName, await hashPassword(request.body.password)],
        );
        const token = await issueUserSession(pool, id);
        return reply.code(201).send({
          token,
          expiresIn: USER_SESSION_SECONDS,
          user: publicUser(result.rows[0]),
        });
      } catch (error) {
        if (error?.code === '23505') {
          return reply.code(409).send({
            error: 'email_exists',
            message: '這個 Email 已註冊',
          });
        }
        throw error;
      }
    },
  );

  app.post(
    '/v1/auth/login',
    { config: { rateLimit: { max: 12, timeWindow: '10 minutes' } } },
    async (request, reply) => {
      const controls = await accessControls(pool);
      if (!controls.login_enabled) {
        return reply.code(403).send({
          error: 'login_disabled',
          message: '系統目前暫停登入，請稍後再試',
        });
      }
      const password =
        typeof request.body?.password === 'string' ? request.body.password : '';
      const user = await verifyUserCredentials(pool, request.body?.email, password);
      if (!user) {
        return reply.code(401).send({
          error: 'invalid_credentials',
          message: 'Email 或密碼不正確',
        });
      }
      if (user.status !== 'active') {
        return reply.code(403).send({
          error: 'account_suspended',
          message: '此帳號已停權，請聯絡管理員',
        });
      }
      const token = await issueUserSession(pool, user.id);
      await pool.query(
        `UPDATE users SET last_login_at = now(), updated_at = now()
          WHERE id = $1`,
        [user.id],
      );
      return {
        token,
        expiresIn: USER_SESSION_SECONDS,
        user: publicUser(user),
      };
    },
  );

  app.post('/v1/auth/logout', async (request, reply) => {
    const token = bearerToken(request);
    if (token) {
      await pool.query(`DELETE FROM user_sessions WHERE token_hash = $1`, [
        hashToken(token),
      ]);
    }
    return reply.code(204).send();
  });

  app.get('/v1/account', async (request, reply) => {
    const user = await authenticateUser(pool, request);
    if (!user) {
      return reply.code(401).send({
        error: 'unauthorized',
        message: '請先登入',
      });
    }
    return { user: publicUser(user) };
  });

  app.patch('/v1/account', async (request, reply) => {
    const user = await authenticateUser(pool, request);
    if (!user) {
      return reply.code(401).send({ error: 'unauthorized' });
    }
    const displayName =
      typeof request.body?.displayName === 'string'
        ? request.body.displayName.trim().slice(0, 80)
        : '';
    if (!displayName) {
      return reply.code(400).send({
        error: 'invalid_display_name',
        message: '顯示名稱不可空白',
      });
    }
    const result = await pool.query(
      `UPDATE users SET display_name = $2, updated_at = now()
        WHERE id = $1
        RETURNING id, email, display_name, status, created_at, last_login_at`,
      [user.id, displayName],
    );
    return { user: publicUser(result.rows[0]) };
  });

  app.put('/v1/sync', async (request, reply) => {
    const user = await authenticateUser(pool, request);
    if (!user) {
      return reply.code(401).send({
        error: 'unauthorized',
        message: '請先登入',
      });
    }
    const payload = request.body?.data;
    // 'shaoloop-backup' is accepted alongside the current 'recallloop-backup'
    // tag so backups exported before the ShaoLoop → RecallLoop rename still sync.
    if (
      !payload ||
      typeof payload !== 'object' ||
      Array.isArray(payload) ||
      !['recallloop-backup', 'shaoloop-backup'].includes(payload.format)
    ) {
      return reply.code(400).send({
        error: 'invalid_backup',
        message: '同步資料不是有效的 RecallLoop 備份',
      });
    }
    const encoded = JSON.stringify(payload);
    const sizeBytes = Buffer.byteLength(encoded);
    if (sizeBytes > MAX_BACKUP_BYTES) {
      return reply.code(413).send({
        error: 'backup_too_large',
        message: '備份超過 5 MB 上限',
      });
    }
    const checksum = createHash('sha256').update(encoded).digest('hex');
    const clientUpdatedAt =
      typeof request.body?.clientUpdatedAt === 'string'
        ? request.body.clientUpdatedAt
        : null;
    const result = await pool.query(
      `INSERT INTO user_backups (
         user_id, revision, payload, checksum, size_bytes, client_updated_at
       ) VALUES ($1, 1, $2::jsonb, $3, $4, $5)
       ON CONFLICT (user_id) DO UPDATE
         SET revision = user_backups.revision + 1,
             payload = EXCLUDED.payload,
             checksum = EXCLUDED.checksum,
             size_bytes = EXCLUDED.size_bytes,
             client_updated_at = EXCLUDED.client_updated_at,
             server_updated_at = now()
       RETURNING revision, checksum, size_bytes, client_updated_at,
                 server_updated_at`,
      [user.id, encoded, checksum, sizeBytes, clientUpdatedAt],
    );
    return {
      revision: result.rows[0].revision,
      checksum: result.rows[0].checksum,
      sizeBytes: result.rows[0].size_bytes,
      clientUpdatedAt: result.rows[0].client_updated_at,
      serverUpdatedAt: result.rows[0].server_updated_at,
    };
  });

  app.get('/v1/sync', async (request, reply) => {
    const user = await authenticateUser(pool, request);
    if (!user) {
      return reply.code(401).send({
        error: 'unauthorized',
        message: '請先登入',
      });
    }
    const result = await pool.query(
      `SELECT revision, payload, checksum, size_bytes, client_updated_at,
              server_updated_at
         FROM user_backups WHERE user_id = $1`,
      [user.id],
    );
    if (!result.rows[0]) {
      return reply.code(404).send({
        error: 'backup_not_found',
        message: '伺服器尚無此帳號的備份',
      });
    }
    const row = result.rows[0];
    return {
      revision: row.revision,
      data: row.payload,
      checksum: row.checksum,
      sizeBytes: row.size_bytes,
      clientUpdatedAt: row.client_updated_at,
      serverUpdatedAt: row.server_updated_at,
    };
  });
}

