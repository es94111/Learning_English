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

const ALL_SCOPES = ['content:read', 'content:admin', 'progress:read'];
const SCOPE_LABELS = {
  'content:read': '查詢字典與已發布的學習內容',
  'content:admin': '管理學習內容與使用者帳號（含刪除等破壞性操作）',
  'progress:read': '讀取你自己的學習紀錄與進度，供 AI 分析並提供讀書建議',
};

function scopesForPrincipal(kind) {
  if (kind === 'admin') return ['content:read', 'content:admin'];
  return ['content:read', 'progress:read'];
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

// Shared <head> for the three OAuth-flow pages below, reusing the same
// site.css tokens/components as the admin login screen (server/public/
// admin.html) so an external MCP client's login/consent flow still feels
// like part of RecallLoop rather than an unstyled interstitial.
function pageHead(title) {
  return `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="theme-color" content="#173b34">
<title>${escapeHtml(title)}</title>
<link rel="icon" href="/assets/app-icon.png">
<link rel="stylesheet" href="/assets/site.css">`;
}

function errorPage(message) {
  return `<!doctype html>
<html lang="zh-Hant">
<head>
${pageHead('授權錯誤｜RecallLoop')}
</head>
<body class="admin-page">
  <main class="auth-shell">
    <div class="auth-card">
      <img src="/assets/app-icon.png" alt="" width="48" height="48">
      <h1>無法完成授權</h1>
      <p>${escapeHtml(message)}</p>
      <a class="back-link" href="/">← 回 RecallLoop 首頁</a>
    </div>
  </main>
</body>
</html>`;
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
  return `<!doctype html>
<html lang="zh-Hant">
<head>
${pageHead('正在導向...｜RecallLoop')}
<meta http-equiv="refresh" content="0;url=${escaped}">
</head>
<body class="admin-page">
  <main class="auth-shell">
    <div class="auth-card">
      <div class="auth-spinner" aria-hidden="true"></div>
      <h1>正在導向回應用程式</h1>
      <p>如果沒有自動跳轉，請點擊<a href="${escaped}">繼續</a>。</p>
    </div>
  </main>
</body>
</html>`;
}

function consentPage({ clientName, scopes, hidden, error, loginAs = 'user' }) {
  const scopeList = scopes
    .map((scope) => `<li>${escapeHtml(SCOPE_LABELS[scope] || scope)}</li>`)
    .join('');
  const hiddenInputs = Object.entries(hidden)
    .map(([name, value]) => `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`)
    .join('\n          ');
  const safeClientName = escapeHtml(clientName);
  const userChecked = loginAs === 'admin' ? '' : ' checked';
  const adminChecked = loginAs === 'admin' ? ' checked' : '';
  return `<!doctype html>
<html lang="zh-Hant">
<head>
${pageHead(`授權 ${clientName}｜RecallLoop`)}
</head>
<body class="admin-page">
  <main class="login-shell">
    <section class="login-brand">
      <a class="brand brand-light" href="/">
        <img src="/assets/app-icon.png" alt="" width="52" height="52">
        <span>RecallLoop</span>
      </a>
      <div>
        <p class="eyebrow">MCP AUTHORIZATION</p>
        <h1>把學習紀錄交給<br>值得信任的助手。</h1>
        <p>只有你在下方同意的權限範圍會被授予，隨時可以撤銷。</p>
      </div>
      <p class="login-footnote">存取權杖將於 1 小時後過期，重新整理頁面即可再次授權。</p>
    </section>
    <section class="login-panel">
      <div class="login-form">
        <p class="eyebrow">AUTHORIZE ACCESS</p>
        <h2>${safeClientName}</h2>
        <p>要求存取你的 RecallLoop 帳號，登入以授權下列權限：</p>
        <ul class="trust-list stacked">${scopeList}</ul>
        <form method="post" action="/oauth/authorize">
          ${hiddenInputs}
          <fieldset class="login-role-picker">
            <legend>登入身分</legend>
            <label class="role-option">
              <input type="radio" name="login_as" value="user"${userChecked}>
              <span>一般使用者（App 帳號，可讀取個人學習進度）</span>
            </label>
            <label class="role-option">
              <input type="radio" name="login_as" value="admin"${adminChecked}>
              <span>網站管理員（管理內容與使用者帳號）</span>
            </label>
          </fieldset>
          <label>
            <span>Email</span>
            <input type="email" name="email" required autofocus autocomplete="username">
          </label>
          <label>
            <span>密碼</span>
            <input type="password" name="password" required autocomplete="current-password">
          </label>
          <p class="form-message error-message" role="alert">${error ? escapeHtml(error) : ''}</p>
          <button class="button button-primary button-wide" type="submit">登入並授權</button>
        </form>
        <a class="back-link" href="/">← 取消，回 RecallLoop 首頁</a>
      </div>
    </section>
  </main>
</body>
</html>`;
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
      // The caller declares which identity they mean to authenticate as,
      // rather than the server inferring it by trying admin credentials
      // then falling back to a users-table lookup. A cascade like that is
      // ambiguous — and unusable — whenever an admin's email/password
      // happens to be identical to one of their own regular App accounts,
      // since the admin branch would always win and the user branch would
      // never even be attempted. Explicit selection also means an
      // incorrect guess never silently escalates into the other identity.
      const loginAs = body.login_as === 'admin' ? 'admin' : 'user';

      let principalKind = null;
      let principalId = null;
      if (loginAs === 'admin') {
        if (verifyAdminCredentials(config, email, password)) {
          principalKind = 'admin';
          principalId = config.admin.email;
        }
      } else {
        const user = await verifyUserCredentials(pool, email, password);
        if (user && user.status === 'active') {
          principalKind = 'user';
          principalId = user.id;
        }
      }

      if (!principalKind) {
        const roleLabel = loginAs === 'admin' ? '管理員' : '使用者';
        return reply.type('text/html').send(
          consentPage({
            clientName: client.clientName,
            scopes: requestedScopes,
            hidden,
            loginAs,
            error: `${roleLabel} Email 或密碼不正確`,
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
            loginAs,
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
