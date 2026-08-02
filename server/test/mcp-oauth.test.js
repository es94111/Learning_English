import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';

import { buildApp } from '../src/app.js';
import { createId, hashPassword } from '../src/auth.js';
import { FakeTtsProvider } from '../src/tts-provider.js';
import { createFakeMcpPool } from './helpers/mcp-fake-pool.js';

const CLIENT_ID = 'https://mcp-client.example.com/.well-known/client.json';
const REDIRECT_URI = 'https://mcp-client.example.com/oauth/callback';
const RESOURCE = 'https://api.example.com/mcp';

function createPkcePair() {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

function fixtures() {
  const pool = createFakeMcpPool();
  const storage = { async ready() {} };
  const config = {
    logLevel: 'silent',
    trustProxy: false,
    corsOrigins: true,
    publicBaseUrl: 'https://api.example.com',
    adminApiKey: 'a'.repeat(32),
    admin: { email: 'admin@example.com', password: 'local-test-admin-password' },
    tts: {
      provider: 'fake',
      defaultVoice: 'marin',
      maxTextLength: 2000,
      openai: { model: 'gpt-4o-mini-tts', voice: 'marin', instructions: 'Speak clearly.' },
    },
    s3: { deliveryMode: 'proxy' },
    turnstile: { secret: '' },
  };
  const cimdFetch = async (clientId) => ({
    client_id: clientId,
    client_name: 'Test MCP Client',
    redirect_uris: [REDIRECT_URI],
  });
  return { pool, storage, config, cimdFetch };
}

async function buildTestApp(fixture) {
  return buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
}

function authorizeUrl(extra = {}) {
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    resource: RESOURCE,
    scope: 'content:read content:admin',
    state: 'xyz',
    ...extra,
  });
  return `/oauth/authorize?${params.toString()}`;
}

async function seedUser(pool, { email, password, displayName = 'Reader' }) {
  const id = createId();
  pool.users.set(id, {
    id,
    email,
    display_name: displayName,
    password_hash: await hashPassword(password),
    status: 'active',
    created_at: new Date().toISOString(),
    last_login_at: null,
  });
  return id;
}

test('serves RFC 9728 protected-resource and RFC 8414 authorization-server metadata', async () => {
  const fixture = fixtures();
  const app = await buildTestApp(fixture);

  const resourceMeta = await app.inject({ method: 'GET', url: '/.well-known/oauth-protected-resource' });
  assert.equal(resourceMeta.statusCode, 200);
  assert.deepEqual(resourceMeta.json(), {
    resource: RESOURCE,
    authorization_servers: ['https://api.example.com'],
  });

  const asMeta = await app.inject({ method: 'GET', url: '/.well-known/oauth-authorization-server' });
  assert.equal(asMeta.statusCode, 200);
  const body = asMeta.json();
  assert.equal(body.issuer, 'https://api.example.com');
  assert.deepEqual(body.code_challenge_methods_supported, ['S256']);
  assert.equal(body.client_id_metadata_document_supported, true);
  assert.equal(body.authorization_response_iss_parameter_supported, true);
  assert.equal(body.registration_endpoint, undefined);

  await app.close();
});

test('rejects an authorize request without PKCE', async () => {
  const fixture = fixtures();
  const app = await buildTestApp(fixture);
  const response = await app.inject({
    method: 'GET',
    url: authorizeUrl({ code_challenge: '', code_challenge_method: '' }),
  });
  assert.equal(response.statusCode, 400);
  assert.match(response.body, /PKCE/);
  await app.close();
});

test('rejects a redirect_uri not registered for the client', async () => {
  const fixture = fixtures();
  const { challenge } = createPkcePair();
  const app = await buildTestApp(fixture);
  const response = await app.inject({
    method: 'GET',
    url: authorizeUrl({
      redirect_uri: 'https://attacker.example.com/callback',
      code_challenge: challenge,
      code_challenge_method: 'S256',
    }),
  });
  assert.equal(response.statusCode, 400);
  assert.match(response.body, /redirect_uri/);
  await app.close();
});

test('shows an error page (not a redirect) when the CIMD client_id cannot be fetched', async () => {
  const fixture = fixtures();
  fixture.cimdFetch = async () => {
    throw new Error('boom');
  };
  const { challenge } = createPkcePair();
  const app = await buildTestApp(fixture);
  const response = await app.inject({
    method: 'GET',
    url: authorizeUrl({ code_challenge: challenge, code_challenge_method: 'S256' }),
  });
  assert.equal(response.statusCode, 400);
  assert.match(response.headers['content-type'], /text\/html/);
  await app.close();
});

test('completes authorize -> token for an admin login, granting both scopes, via a 200 HTML page (not a redirect)', async () => {
  const fixture = fixtures();
  const { verifier, challenge } = createPkcePair();
  const app = await buildTestApp(fixture);

  const getResponse = await app.inject({
    method: 'GET',
    url: authorizeUrl({ code_challenge: challenge, code_challenge_method: 'S256' }),
  });
  assert.equal(getResponse.statusCode, 200);
  assert.match(getResponse.body, /<form method="post" action="\/oauth\/authorize">/);

  const postResponse = await app.inject({
    method: 'POST',
    url: '/oauth/authorize',
    payload: {
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      resource: RESOURCE,
      state: 'xyz',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      scope: 'content:read content:admin',
      login_as: 'admin',
      email: fixture.config.admin.email,
      password: fixture.config.admin.password,
    },
  });

  // The core regression this guards against: a 3xx here gets silently
  // blocked by a `form-action` CSP on the redirect target (see
  // references/oauth-pitfalls.md in the mcp-server-setup skill).
  assert.equal(postResponse.statusCode, 200);
  assert.match(postResponse.headers['content-type'], /text\/html/);
  assert.match(postResponse.body, /meta http-equiv="refresh"/);

  const [, redirectTarget] = /content="0;url=([^"]+)"/.exec(postResponse.body);
  const target = new URL(redirectTarget.replace(/&amp;/g, '&'));
  assert.equal(`${target.origin}${target.pathname}`, REDIRECT_URI);
  assert.equal(target.searchParams.get('state'), 'xyz');
  assert.equal(target.searchParams.get('iss'), 'https://api.example.com');
  const code = target.searchParams.get('code');
  assert.ok(code);

  const tokenResponse = await app.inject({
    method: 'POST',
    url: '/oauth/token',
    payload: {
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
      resource: RESOURCE,
      code_verifier: verifier,
    },
  });
  assert.equal(tokenResponse.statusCode, 200);
  const tokenBody = tokenResponse.json();
  assert.equal(tokenBody.token_type, 'Bearer');
  assert.equal(tokenBody.scope, 'content:read content:admin');
  assert.ok(tokenBody.access_token);
  assert.ok(tokenBody.refresh_token);

  const rotated = await app.inject({
    method: 'POST',
    url: '/oauth/token',
    payload: { grant_type: 'refresh_token', refresh_token: tokenBody.refresh_token },
  });
  assert.equal(rotated.statusCode, 200);
  assert.ok(rotated.json().access_token);
  assert.notEqual(rotated.json().refresh_token, tokenBody.refresh_token);

  const reused = await app.inject({
    method: 'POST',
    url: '/oauth/token',
    payload: { grant_type: 'refresh_token', refresh_token: tokenBody.refresh_token },
  });
  assert.equal(reused.statusCode, 400);
  assert.equal(reused.json().error, 'invalid_grant');

  await app.close();
});

test('grants only content:read to a regular user login even when content:admin is requested', async () => {
  const fixture = fixtures();
  await seedUser(fixture.pool, { email: 'reader@example.com', password: 'reader-password-123' });
  const { verifier, challenge } = createPkcePair();
  const app = await buildTestApp(fixture);

  const postResponse = await app.inject({
    method: 'POST',
    url: '/oauth/authorize',
    payload: {
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      resource: RESOURCE,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      scope: 'content:read content:admin',
      login_as: 'user',
      email: 'reader@example.com',
      password: 'reader-password-123',
    },
  });
  assert.equal(postResponse.statusCode, 200);
  const [, redirectTarget] = /content="0;url=([^"]+)"/.exec(postResponse.body);
  const code = new URL(redirectTarget.replace(/&amp;/g, '&')).searchParams.get('code');

  const tokenResponse = await app.inject({
    method: 'POST',
    url: '/oauth/token',
    payload: {
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
      resource: RESOURCE,
      code_verifier: verifier,
    },
  });
  assert.equal(tokenResponse.statusCode, 200);
  assert.equal(tokenResponse.json().scope, 'content:read');

  await app.close();
});

test('grants progress:read to a regular user login but never to an admin login', async () => {
  const fixture = fixtures();
  await seedUser(fixture.pool, { email: 'reader@example.com', password: 'reader-password-123' });
  const app = await buildTestApp(fixture);

  async function authorizeAndExchange({ email, password, loginAs }) {
    const { verifier, challenge } = createPkcePair();
    const postResponse = await app.inject({
      method: 'POST',
      url: '/oauth/authorize',
      payload: {
        client_id: CLIENT_ID,
        redirect_uri: REDIRECT_URI,
        resource: RESOURCE,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        scope: 'content:read content:admin progress:read',
        login_as: loginAs,
        email,
        password,
      },
    });
    const [, redirectTarget] = /content="0;url=([^"]+)"/.exec(postResponse.body);
    const code = new URL(redirectTarget.replace(/&amp;/g, '&')).searchParams.get('code');
    const tokenResponse = await app.inject({
      method: 'POST',
      url: '/oauth/token',
      payload: {
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT_URI,
        resource: RESOURCE,
        code_verifier: verifier,
      },
    });
    return tokenResponse.json().scope;
  }

  const userScope = await authorizeAndExchange({
    email: 'reader@example.com',
    password: 'reader-password-123',
    loginAs: 'user',
  });
  assert.equal(userScope, 'content:read progress:read');

  const adminScope = await authorizeAndExchange({
    email: fixture.config.admin.email,
    password: fixture.config.admin.password,
    loginAs: 'admin',
  });
  assert.equal(adminScope, 'content:read content:admin');

  await app.close();
});

// The scenario a real admin hit: their admin credentials and their own
// regular App account happen to have the identical email AND password.
// Before login_as existed, admin verification ran first unconditionally,
// so this combination could only ever resolve to admin — the user branch
// was unreachable no matter what the caller wanted. login_as removes that
// ambiguity: the same exact credentials must resolve to whichever identity
// was explicitly requested, never silently default to admin.
test('an explicit login_as choice — not credential order — decides identity when admin and user credentials are byte-identical', async () => {
  const fixture = fixtures();
  const SHARED_EMAIL = 'both@example.com';
  const SHARED_PASSWORD = fixture.config.admin.password;
  await seedUser(fixture.pool, { email: SHARED_EMAIL, password: SHARED_PASSWORD });
  fixture.config.admin.email = SHARED_EMAIL;
  const app = await buildTestApp(fixture);

  async function authorizeAs(loginAs) {
    const { verifier, challenge } = createPkcePair();
    const postResponse = await app.inject({
      method: 'POST',
      url: '/oauth/authorize',
      payload: {
        client_id: CLIENT_ID,
        redirect_uri: REDIRECT_URI,
        resource: RESOURCE,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        scope: 'content:read content:admin progress:read',
        login_as: loginAs,
        email: SHARED_EMAIL,
        password: SHARED_PASSWORD,
      },
    });
    const [, redirectTarget] = /content="0;url=([^"]+)"/.exec(postResponse.body);
    const code = new URL(redirectTarget.replace(/&amp;/g, '&')).searchParams.get('code');
    const tokenResponse = await app.inject({
      method: 'POST',
      url: '/oauth/token',
      payload: {
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT_URI,
        resource: RESOURCE,
        code_verifier: verifier,
      },
    });
    return tokenResponse.json().scope;
  }

  assert.equal(await authorizeAs('admin'), 'content:read content:admin');
  assert.equal(await authorizeAs('user'), 'content:read progress:read');

  await app.close();
});

test('rejects the wrong PKCE code_verifier at the token endpoint', async () => {
  const fixture = fixtures();
  const { challenge } = createPkcePair();
  const app = await buildTestApp(fixture);

  const postResponse = await app.inject({
    method: 'POST',
    url: '/oauth/authorize',
    payload: {
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      resource: RESOURCE,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      scope: 'content:read',
      login_as: 'admin',
      email: fixture.config.admin.email,
      password: fixture.config.admin.password,
    },
  });
  const [, redirectTarget] = /content="0;url=([^"]+)"/.exec(postResponse.body);
  const code = new URL(redirectTarget.replace(/&amp;/g, '&')).searchParams.get('code');

  const tokenResponse = await app.inject({
    method: 'POST',
    url: '/oauth/token',
    payload: {
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
      resource: RESOURCE,
      code_verifier: 'totally-the-wrong-verifier',
    },
  });
  assert.equal(tokenResponse.statusCode, 400);
  assert.equal(tokenResponse.json().error, 'invalid_grant');

  await app.close();
});

test('rejects redeeming the same authorization code twice', async () => {
  const fixture = fixtures();
  const { verifier, challenge } = createPkcePair();
  const app = await buildTestApp(fixture);

  const postResponse = await app.inject({
    method: 'POST',
    url: '/oauth/authorize',
    payload: {
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      resource: RESOURCE,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      scope: 'content:read',
      login_as: 'admin',
      email: fixture.config.admin.email,
      password: fixture.config.admin.password,
    },
  });
  const [, redirectTarget] = /content="0;url=([^"]+)"/.exec(postResponse.body);
  const code = new URL(redirectTarget.replace(/&amp;/g, '&')).searchParams.get('code');
  const tokenPayload = {
    grant_type: 'authorization_code',
    code,
    redirect_uri: REDIRECT_URI,
    resource: RESOURCE,
    code_verifier: verifier,
  };

  const first = await app.inject({ method: 'POST', url: '/oauth/token', payload: tokenPayload });
  assert.equal(first.statusCode, 200);

  const second = await app.inject({ method: 'POST', url: '/oauth/token', payload: tokenPayload });
  assert.equal(second.statusCode, 400);
  assert.equal(second.json().error, 'invalid_grant');

  await app.close();
});

test('/mcp requires a bearer token and advertises the resource metadata URL for discovery', async () => {
  const fixture = fixtures();
  const app = await buildTestApp(fixture);
  const response = await app.inject({
    method: 'POST',
    url: '/mcp',
    payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
  });
  assert.equal(response.statusCode, 401);
  assert.match(
    response.headers['www-authenticate'],
    /resource_metadata="https:\/\/api\.example\.com\/\.well-known\/oauth-protected-resource"/,
  );
  await app.close();
});
