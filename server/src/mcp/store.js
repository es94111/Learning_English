import { createOpaqueToken, hashToken } from '../auth.js';
import { fetchClientMetadataDocument, validateClientMetadataDocument } from './cimd.js';

export const AUTH_CODE_TTL_SECONDS = 60;
export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;
const CLIENT_CACHE_TTL_MS = 60 * 60 * 1000;

// Fetches and caches a Client ID Metadata Document. `cimdFetch` is
// injectable so tests don't need a real HTTPS/DNS round trip; whichever
// function supplies the document, it's always re-validated here so caching
// can't become a bypass for the CIMD SSRF/shape checks in cimd.js.
export async function getOrFetchClient(
  pool,
  clientId,
  { cimdFetch = fetchClientMetadataDocument } = {},
) {
  const cached = await pool.query(
    `SELECT client_id, client_name, redirect_uris, fetched_at
       FROM mcp_clients WHERE client_id = $1`,
    [clientId],
  );
  const row = cached.rows[0];
  if (row && Date.now() - new Date(row.fetched_at).getTime() < CLIENT_CACHE_TTL_MS) {
    return { clientId: row.client_id, clientName: row.client_name, redirectUris: row.redirect_uris };
  }

  const doc = await cimdFetch(clientId);
  validateClientMetadataDocument(clientId, doc);

  await pool.query(
    `INSERT INTO mcp_clients (client_id, client_name, redirect_uris, metadata, fetched_at)
     VALUES ($1, $2, $3::jsonb, $4::jsonb, now())
     ON CONFLICT (client_id) DO UPDATE
       SET client_name = EXCLUDED.client_name,
           redirect_uris = EXCLUDED.redirect_uris,
           metadata = EXCLUDED.metadata,
           fetched_at = now()`,
    [clientId, doc.client_name, JSON.stringify(doc.redirect_uris), JSON.stringify(doc)],
  );
  return { clientId, clientName: doc.client_name, redirectUris: doc.redirect_uris };
}

export async function issueAuthorizationCode(
  pool,
  {
    clientId,
    redirectUri,
    resource,
    scope,
    codeChallenge,
    principalKind,
    principalId,
    ttlSeconds = AUTH_CODE_TTL_SECONDS,
  },
) {
  const code = createOpaqueToken();
  await pool.query(
    `INSERT INTO mcp_authorization_codes (
       code_hash, client_id, redirect_uri, resource, scope, code_challenge,
       principal_kind, principal_id, expires_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now() + ($9 * interval '1 second'))`,
    [
      hashToken(code),
      clientId,
      redirectUri,
      resource,
      scope,
      codeChallenge,
      principalKind,
      principalId,
      ttlSeconds,
    ],
  );
  return code;
}

// Atomically marks a code used-and-unexpired in one statement so a code
// can never be redeemed twice, even under concurrent requests.
export async function consumeAuthorizationCode(pool, code) {
  const result = await pool.query(
    `UPDATE mcp_authorization_codes SET used_at = now()
      WHERE code_hash = $1 AND used_at IS NULL AND expires_at > now()
      RETURNING client_id, redirect_uri, resource, scope, code_challenge,
                principal_kind, principal_id`,
    [hashToken(code)],
  );
  return result.rows[0] ?? null;
}

export async function issueTokenPair(
  pool,
  { clientId, principalKind, principalId, scope, resource },
) {
  const accessToken = createOpaqueToken();
  const refreshToken = createOpaqueToken();
  await pool.query(
    `INSERT INTO mcp_access_tokens (
       token_hash, client_id, principal_kind, principal_id, scope, resource, expires_at
     ) VALUES ($1,$2,$3,$4,$5,$6, now() + ($7 * interval '1 second'))`,
    [
      hashToken(accessToken),
      clientId,
      principalKind,
      principalId,
      scope,
      resource,
      ACCESS_TOKEN_TTL_SECONDS,
    ],
  );
  await pool.query(
    `INSERT INTO mcp_refresh_tokens (
       token_hash, client_id, principal_kind, principal_id, scope, resource, expires_at
     ) VALUES ($1,$2,$3,$4,$5,$6, now() + ($7 * interval '1 second'))`,
    [
      hashToken(refreshToken),
      clientId,
      principalKind,
      principalId,
      scope,
      resource,
      REFRESH_TOKEN_TTL_SECONDS,
    ],
  );
  return { accessToken, refreshToken, expiresIn: ACCESS_TOKEN_TTL_SECONDS };
}

export async function verifyAccessToken(pool, token) {
  const result = await pool.query(
    `SELECT client_id, principal_kind, principal_id, scope, resource
       FROM mcp_access_tokens WHERE token_hash = $1 AND expires_at > now()`,
    [hashToken(token)],
  );
  return result.rows[0] ?? null;
}

// Rotates on use: the old refresh token is deleted (single use) and a
// fresh access+refresh pair is issued for the same principal/scope.
export async function rotateRefreshToken(pool, refreshToken) {
  const result = await pool.query(
    `DELETE FROM mcp_refresh_tokens WHERE token_hash = $1 AND expires_at > now()
      RETURNING client_id, principal_kind, principal_id, scope, resource`,
    [hashToken(refreshToken)],
  );
  const record = result.rows[0];
  if (!record) return null;
  return issueTokenPair(pool, {
    clientId: record.client_id,
    principalKind: record.principal_kind,
    principalId: record.principal_id,
    scope: record.scope,
    resource: record.resource,
  });
}
