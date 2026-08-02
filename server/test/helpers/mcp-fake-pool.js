// A small stateful in-memory stand-in for Postgres covering exactly the
// statements server/src/mcp/{store,oauth-routes,tools}.js,
// server/src/learning-progress.js, and account-routes.js's
// verifyUserCredentials issue, keyed on the same SQL substrings this repo's
// other tests already match on (see server/test/app.test.js).
export function createFakeMcpPool() {
  const users = new Map();
  const userBackups = new Map();
  const mcpClients = new Map();
  const mcpCodes = new Map();
  const mcpAccessTokens = new Map();
  const mcpRefreshTokens = new Map();

  async function query(sql, values = []) {
    if (sql.includes('FROM users WHERE email')) {
      const [email] = values;
      const row = [...users.values()].find((u) => u.email === email);
      return { rows: row ? [row] : [] };
    }
    if (sql.includes('FROM user_backups WHERE user_id')) {
      const [userId] = values;
      const row = userBackups.get(userId);
      return { rows: row ? [row] : [] };
    }
    if (sql.includes('SELECT client_id, client_name, redirect_uris, fetched_at')) {
      const [clientId] = values;
      const row = mcpClients.get(clientId);
      return { rows: row ? [row] : [] };
    }
    if (sql.includes('INSERT INTO mcp_clients')) {
      const [clientId, clientName, redirectUris] = values;
      mcpClients.set(clientId, {
        client_id: clientId,
        client_name: clientName,
        redirect_uris: JSON.parse(redirectUris),
        fetched_at: new Date().toISOString(),
      });
      return { rows: [] };
    }
    if (sql.includes('INSERT INTO mcp_authorization_codes')) {
      const [
        codeHash, clientId, redirectUri, resource, scope, codeChallenge,
        principalKind, principalId, ttlSeconds,
      ] = values;
      mcpCodes.set(codeHash, {
        client_id: clientId,
        redirect_uri: redirectUri,
        resource,
        scope,
        code_challenge: codeChallenge,
        principal_kind: principalKind,
        principal_id: principalId,
        used_at: null,
        expiresAtMs: Date.now() + ttlSeconds * 1000,
      });
      return { rows: [] };
    }
    if (sql.includes('UPDATE mcp_authorization_codes SET used_at')) {
      const [codeHash] = values;
      const row = mcpCodes.get(codeHash);
      if (!row || row.used_at || row.expiresAtMs < Date.now()) return { rows: [] };
      row.used_at = Date.now();
      return {
        rows: [{
          client_id: row.client_id,
          redirect_uri: row.redirect_uri,
          resource: row.resource,
          scope: row.scope,
          code_challenge: row.code_challenge,
          principal_kind: row.principal_kind,
          principal_id: row.principal_id,
        }],
      };
    }
    if (sql.includes('INSERT INTO mcp_access_tokens')) {
      const [tokenHash, clientId, principalKind, principalId, scope, resource, ttlSeconds] = values;
      mcpAccessTokens.set(tokenHash, {
        client_id: clientId,
        principal_kind: principalKind,
        principal_id: principalId,
        scope,
        resource,
        expiresAtMs: Date.now() + ttlSeconds * 1000,
      });
      return { rows: [] };
    }
    if (sql.includes('FROM mcp_access_tokens')) {
      const [tokenHash] = values;
      const row = mcpAccessTokens.get(tokenHash);
      if (!row || row.expiresAtMs < Date.now()) return { rows: [] };
      return { rows: [row] };
    }
    if (sql.includes('INSERT INTO mcp_refresh_tokens')) {
      const [tokenHash, clientId, principalKind, principalId, scope, resource, ttlSeconds] = values;
      mcpRefreshTokens.set(tokenHash, {
        client_id: clientId,
        principal_kind: principalKind,
        principal_id: principalId,
        scope,
        resource,
        expiresAtMs: Date.now() + ttlSeconds * 1000,
      });
      return { rows: [] };
    }
    if (sql.includes('DELETE FROM mcp_refresh_tokens')) {
      const [tokenHash] = values;
      const row = mcpRefreshTokens.get(tokenHash);
      mcpRefreshTokens.delete(tokenHash);
      if (!row || row.expiresAtMs < Date.now()) return { rows: [] };
      return { rows: [row] };
    }
    return { rows: [], rowCount: 0 };
  }

  return { query, users, userBackups };
}
