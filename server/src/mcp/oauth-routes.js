import { createHash } from 'node:crypto';

import { verifyAdminCredentials } from '../admin-routes.js';
import { normalizeEmail, secureEqual } from '../auth.js';
import { verifyUserCredentials } from '../account-routes.js';
import { CimdError, fetchClientMetadataDocument } from './cimd.js';
import {
  consumeAuthorizationCode,
  getOrFetchClient,
  issueAuthorizationCode,
  issueTokenPair,
  rotateRefreshToken,
} from './store.js';

const ALL_SCOPES = ['content:read', 'content:admin'];
const SCOPE_LABELS = {
  'content:read': '查詢字典與已發布的學習內容',
  'content:admin': '管理學習內容與使用者帳號（含刪除等破壞性操作）',
};

function scopesForPrincipal(kind) {
  return kind === 'admin' ? ['content:read', 'content:admin'] : ['content:read'];
}

function issuerUrl(config) {
  return config.publicBaseUrl;
}

function resourceUrl(config) {
  return `${config.publicBaseUrl}/mcp`;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

function errorPage(message) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>授權錯誤</title></head>
<body><h1>無法完成授權</h1><p>${escapeHtml(message)}</p></body></html>`;
}

// A 200 response whose *document* performs the cross-origin navigation
// back to the client, not a 3xx Location header. A form POST that gets a
// 303 to a different origin is still subject to the site's `form-action`
// CSP directive through the whole redirect chain, which silently strands
// the issued code (see references/oauth-pitfalls.md in the
// mcp-server-setup skill). Once this 200 has committed as a loaded
// document, the meta-refresh/link navigation it performs is a fresh,
// unrestricted navigation.
function redirectPage(url) {
  const escaped = escapeHtml(url);
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="refresh" content="0;url=${escaped}"><title>正在導向...</title></head>
<body><p>正在導向回應用程式，如果沒有自動跳轉，請點擊<a href="${escaped}">繼續</a>。</p></body></html>`;
}

function consentPage({ clientName, scopes, hidden, error }) {
  const scopeList = scopes
    .map((scope) => `<li>${escapeHtml(SCOPE_LABELS[scope] || scope)}</li>`)
    .join('');
  const hiddenInputs = Object.entries(hidden)
    .map(([name, value]) => `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`)
    .join('\n    ');
  return `<!doctype html><html><head><meta charset="utf-8"><title>授權 ${escapeHtml(clientName)}</title></head>
<body>
  <h1>${escapeHtml(clientName)} 要求存取你的 RecallLoop 帳號</h1>
  <p>此應用程式將取得以下權限：</p>
  <ul>${scopeList}</ul>
  ${error ? `<p style="color:#b00020">${escapeHtml(error)}</p>` : ''}
  <form method="post" action="/oauth/authorize">
    ${hiddenInputs}
    <label>Email<br><input type="email" name="email" required autofocus></label><br>
    <label>密碼<br><input type="password" name="password" required></label><br>
    <button type="submit">登入並授權</button>
  </form>
</body></html>`;
}

function parseScopes(value) {
  return (typeof value === 'string' ? value : '')
    .split(' ')
    .filter(Boolean)
    .filter((scope) => ALL_SCOPES.includes(scope));
}

export function registerOAuthRoutes(
  app,
  { config, pool, cimdFetch = fetchClientMetadataDocument },
) {
  app.get('/.well-known/oauth-protected-resource', async () => ({
    resource: resourceUrl(config),
    authorization_servers: [issuerUrl(config)],
  }));
  app.get('/.well-known/oauth-protected-resource/mcp', async () => ({
    resource: resourceUrl(config),
    authorization_servers: [issuerUrl(config)],
  }));

  app.get('/.well-known/oauth-authorization-server', async () => ({
    issuer: issuerUrl(config),
    authorization_endpoint: `${issuerUrl(config)}/oauth/authorize`,
    token_endpoint: `${issuerUrl(config)}/oauth/token`,
    scopes_supported: [...ALL_SCOPES],
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  }));

  app.get('/oauth/authorize', async (request, reply) => {
    const query = request.query || {};
    const clientId = typeof query.client_id === 'string' ? query.client_id : '';
    const redirectUri = typeof query.redirect_uri === 'string' ? query.redirect_uri : '';
    if (!clientId) {
      return reply.code(400).type('text/html').send(errorPage('缺少 client_id'));
    }

    let client;
    try {
      client = await getOrFetchClient(pool, clientId, { cimdFetch });
    } catch (error) {
      const message = error instanceof CimdError ? error.message : '無法取得 client 資訊';
      return reply.code(400).type('text/html').send(errorPage(message));
    }
    if (!client.redirectUris.includes(redirectUri)) {
      return reply.code(400).type('text/html').send(errorPage('redirect_uri 未在 client 的登記清單中'));
    }

    // redirect_uri is now trusted, but we still render an error page (not a
    // redirect) for the remaining checks — only the consent step below ever
    // produces a redirect-shaped response.
    if (query.response_type !== 'code') {
      return reply.code(400).type('text/html').send(errorPage('僅支援 response_type=code'));
    }
    const codeChallenge = typeof query.code_challenge === 'string' ? query.code_challenge : '';
    if (query.code_challenge_method !== 'S256' || !codeChallenge) {
      return reply.code(400).type('text/html').send(errorPage('缺少 PKCE code_challenge（僅支援 S256）'));
    }
    const resource = typeof query.resource === 'string' ? query.resource : '';
    if (resource !== resourceUrl(config)) {
      return reply.code(400).type('text/html').send(errorPage('resource 參數不正確'));
    }
    const scopeParam = typeof query.scope === 'string' ? query.scope : 'content:read';
    const requestedScopes = parseScopes(scopeParam);
    if (!requestedScopes.length) {
      return reply.code(400).type('text/html').send(errorPage('scope 參數不正確'));
    }
    const state = typeof query.state === 'string' ? query.state : '';

    return reply.type('text/html').send(
      consentPage({
        clientName: client.clientName,
        scopes: requestedScopes,
        hidden: {
          client_id: clientId,
          redirect_uri: redirectUri,
          resource,
          state,
          code_challenge: codeChallenge,
          code_challenge_method: query.code_challenge_method,
          scope: requestedScopes.join(' '),
        },
      }),
    );
  });

  app.post(
    '/oauth/authorize',
    { config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } },
    async (request, reply) => {
      const body = request.body || {};
      const clientId = typeof body.client_id === 'string' ? body.client_id : '';
      const redirectUri = typeof body.redirect_uri === 'string' ? body.redirect_uri : '';
      const resource = typeof body.resource === 'string' ? body.resource : '';
      const state = typeof body.state === 'string' ? body.state : '';
      const codeChallenge = typeof body.code_challenge === 'string' ? body.code_challenge : '';
      const requestedScopes = parseScopes(body.scope);

      // Hidden form fields are attacker-controllable input, not a trusted
      // continuation of the GET — re-validate everything server-side.
      let client;
      try {
        client = await getOrFetchClient(pool, clientId, { cimdFetch });
      } catch {
        return reply.code(400).type('text/html').send(errorPage('無法取得 client 資訊'));
      }
      if (!client.redirectUris.includes(redirectUri)) {
        return reply.code(400).type('text/html').send(errorPage('redirect_uri 未在 client 的登記清單中'));
      }
      if (body.code_challenge_method !== 'S256' || !codeChallenge) {
        return reply.code(400).type('text/html').send(errorPage('缺少 PKCE code_challenge'));
      }
      if (resource !== resourceUrl(config)) {
        return reply.code(400).type('text/html').send(errorPage('resource 參數不正確'));
      }
      if (!requestedScopes.length) {
        return reply.code(400).type('text/html').send(errorPage('scope 參數不正確'));
      }

      const hidden = {
        client_id: clientId,
        redirect_uri: redirectUri,
        resource,
        state,
        code_challenge: codeChallenge,
        code_challenge_method: body.code_challenge_method,
        scope: requestedScopes.join(' '),
      };

      const email = normalizeEmail(typeof body.email === 'string' ? body.email : '');
      const password = typeof body.password === 'string' ? body.password : '';

      let principalKind = null;
      let principalId = null;
      if (verifyAdminCredentials(config, email, password)) {
        principalKind = 'admin';
        principalId = config.admin.email;
      } else {
        const user = await verifyUserCredentials(pool, email, password);
        if (user && user.status === 'active') {
          principalKind = 'user';
          principalId = user.id;
        }
      }

      if (!principalKind) {
        return reply.type('text/html').send(
          consentPage({
            clientName: client.clientName,
            scopes: requestedScopes,
            hidden,
            error: 'Email 或密碼不正確',
          }),
        );
      }

      const grantedScopes = requestedScopes.filter((scope) =>
        scopesForPrincipal(principalKind).includes(scope),
      );
      if (!grantedScopes.length) {
        return reply.type('text/html').send(
          consentPage({
            clientName: client.clientName,
            scopes: requestedScopes,
            hidden,
            error: '此帳號沒有足夠的權限授予所要求的範圍',
          }),
        );
      }

      const code = await issueAuthorizationCode(pool, {
        clientId,
        redirectUri,
        resource,
        scope: grantedScopes.join(' '),
        codeChallenge,
        principalKind,
        principalId,
      });

      const redirectTarget = new URL(redirectUri);
      redirectTarget.searchParams.set('code', code);
      if (state) redirectTarget.searchParams.set('state', state);
      redirectTarget.searchParams.set('iss', issuerUrl(config));

      return reply.type('text/html').send(redirectPage(redirectTarget.toString()));
    },
  );

  app.post(
    '/oauth/token',
    { config: { rateLimit: { max: 30, timeWindow: '10 minutes' } } },
    async (request, reply) => {
      const body = request.body || {};

      if (body.grant_type === 'authorization_code') {
        const code = typeof body.code === 'string' ? body.code : '';
        const redirectUri = typeof body.redirect_uri === 'string' ? body.redirect_uri : '';
        const codeVerifier = typeof body.code_verifier === 'string' ? body.code_verifier : '';
        const resource = typeof body.resource === 'string' ? body.resource : '';
        if (!code || !codeVerifier) {
          return reply.code(400).send({
            error: 'invalid_request',
            error_description: '缺少 code 或 code_verifier',
          });
        }
        const record = await consumeAuthorizationCode(pool, code);
        if (!record) {
          return reply.code(400).send({
            error: 'invalid_grant',
            error_description: 'authorization code 無效、已過期或已使用',
          });
        }
        const computedChallenge = createHash('sha256')
          .update(codeVerifier)
          .digest('base64url');
        if (!secureEqual(computedChallenge, record.code_challenge)) {
          return reply.code(400).send({
            error: 'invalid_grant',
            error_description: 'PKCE 驗證失敗',
          });
        }
        if (redirectUri !== record.redirect_uri) {
          return reply.code(400).send({
            error: 'invalid_grant',
            error_description: 'redirect_uri 不符',
          });
        }
        if (resource !== record.resource) {
          return reply.code(400).send({
            error: 'invalid_target',
            error_description: 'resource 不符',
          });
        }
        const tokens = await issueTokenPair(pool, {
          clientId: record.client_id,
          principalKind: record.principal_kind,
          principalId: record.principal_id,
          scope: record.scope,
          resource: record.resource,
        });
        return {
          access_token: tokens.accessToken,
          token_type: 'Bearer',
          expires_in: tokens.expiresIn,
          refresh_token: tokens.refreshToken,
          scope: record.scope,
        };
      }

      if (body.grant_type === 'refresh_token') {
        const refreshToken = typeof body.refresh_token === 'string' ? body.refresh_token : '';
        if (!refreshToken) {
          return reply.code(400).send({
            error: 'invalid_request',
            error_description: '缺少 refresh_token',
          });
        }
        const tokens = await rotateRefreshToken(pool, refreshToken);
        if (!tokens) {
          return reply.code(400).send({
            error: 'invalid_grant',
            error_description: 'refresh_token 無效或已過期',
          });
        }
        return {
          access_token: tokens.accessToken,
          token_type: 'Bearer',
          expires_in: tokens.expiresIn,
          refresh_token: tokens.refreshToken,
        };
      }

      return reply.code(400).send({ error: 'unsupported_grant_type' });
    },
  );
}
