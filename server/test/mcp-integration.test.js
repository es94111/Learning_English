import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

import { buildApp } from '../src/app.js';
import { createId, hashPassword } from '../src/auth.js';
import { FakeTtsProvider } from '../src/tts-provider.js';
import { createFakeMcpPool } from './helpers/mcp-fake-pool.js';

const CLIENT_ID = 'https://mcp-client.example.com/.well-known/client.json';
const REDIRECT_URI = 'https://mcp-client.example.com/oauth/callback';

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

function createPkcePair() {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

// Real end-to-end interop check: runs the actual @modelcontextprotocol/sdk
// client over the real Streamable HTTP wire protocol against a live
// listener (not app.inject()), proving the /mcp route's use of
// reply.hijack() + transport.handleRequest() actually round-trips real
// HTTP, not just that the route code compiles.
test('a real MCP client can authorize, list tools scoped to its grant, and call one', async (t) => {
  const pool = createFakeMcpPool();
  const config = {
    logLevel: 'silent',
    trustProxy: false,
    corsOrigins: true,
    // A truthy placeholder so buildApp registers the OAuth/MCP routes; the
    // real value (with the ephemeral port) is filled in below once known.
    // The route handlers all read config.publicBaseUrl live per-request,
    // so mutating it after registration is safe.
    publicBaseUrl: 'http://placeholder',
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
    client_name: 'Integration Test Client',
    redirect_uris: [REDIRECT_URI],
  });

  const app = await buildApp({
    config,
    pool,
    storage: { async ready() {} },
    ttsProvider: new FakeTtsProvider(),
    cimdFetch,
  });
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  config.publicBaseUrl = address.replace(/\/$/, '');
  t.after(async () => {
    await app.close();
  });

  const resource = `${config.publicBaseUrl}/mcp`;
  const { verifier, challenge } = createPkcePair();

  const authorizePost = await fetch(`${config.publicBaseUrl}/oauth/authorize`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      resource,
      state: 'integration-test',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      scope: 'content:read',
      login_as: 'admin',
      email: config.admin.email,
      password: config.admin.password,
    }),
  });
  assert.equal(authorizePost.status, 200);
  const authorizeHtml = await authorizePost.text();
  const [, redirectTarget] = /content="0;url=([^"]+)"/.exec(authorizeHtml);
  const code = new URL(redirectTarget.replace(/&amp;/g, '&')).searchParams.get('code');
  assert.ok(code);

  const tokenResponse = await fetch(`${config.publicBaseUrl}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
      resource,
      code_verifier: verifier,
    }),
  });
  assert.equal(tokenResponse.status, 200);
  const { access_token: accessToken } = await tokenResponse.json();
  assert.ok(accessToken);

  const transport = new StreamableHTTPClientTransport(new URL(`${config.publicBaseUrl}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
  const client = new Client({ name: 'integration-test-client', version: '1.0.0' });
  await client.connect(transport);
  t.after(async () => {
    await client.close();
  });

  const { tools } = await client.listTools();
  const toolNames = tools.map((tool) => tool.name).sort();
  // A content:read-scoped token must never even see admin tools.
  assert.deepEqual(toolNames, [
    'get_dictionary_entry',
    'get_sources',
    'list_content',
    'search_dictionary',
  ]);

  const result = await client.callTool({ name: 'get_sources', arguments: {} });
  assert.equal(result.isError, undefined);
  const payload = JSON.parse(result.content[0].text);
  assert.ok(payload.sources.some((source) => source.name === 'Open English WordNet'));
});

// Proves the progress:read wiring end to end: a regular user login grants
// progress:read (not content:admin), and get_my_learning_summary reads back
// exactly that user's own synced backup over the real MCP wire protocol.
test('a user login can list and call get_my_learning_summary scoped to their own synced backup', async (t) => {
  const pool = createFakeMcpPool();
  const userId = await seedUser(pool, { email: 'reader@example.com', password: 'reader-password-123' });
  pool.userBackups.set(userId, {
    payload: {
      exportedAt: '2026-08-02T10:00:00.000Z',
      learning_items: [{ id: 'w1', term: 'ubiquitous', translation: '無所不在的', item_type: 'word' }],
      review_states: [
        {
          item_id: 'w1', status: '學習中', difficulty: 6, stability: 0.4,
          due_at: '2020-01-01T00:00:00.000Z', last_reviewed_at: '2020-01-01T00:00:00.000Z',
          reason: '首次作答未獨立答對',
        },
      ],
      mistakes: [],
      review_logs: [],
      wordbook: [],
    },
    server_updated_at: '2026-08-02T10:00:00.000Z',
  });

  const config = {
    logLevel: 'silent',
    trustProxy: false,
    corsOrigins: true,
    publicBaseUrl: 'http://placeholder',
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
    client_name: 'Integration Test Client',
    redirect_uris: [REDIRECT_URI],
  });

  const app = await buildApp({
    config,
    pool,
    storage: { async ready() {} },
    ttsProvider: new FakeTtsProvider(),
    cimdFetch,
  });
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  config.publicBaseUrl = address.replace(/\/$/, '');
  t.after(async () => {
    await app.close();
  });

  const resource = `${config.publicBaseUrl}/mcp`;
  const { verifier, challenge } = createPkcePair();

  const authorizePost = await fetch(`${config.publicBaseUrl}/oauth/authorize`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      resource,
      state: 'integration-test',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      scope: 'content:read progress:read content:admin',
      login_as: 'user',
      email: 'reader@example.com',
      password: 'reader-password-123',
    }),
  });
  assert.equal(authorizePost.status, 200);
  const authorizeHtml = await authorizePost.text();
  const [, redirectTarget] = /content="0;url=([^"]+)"/.exec(authorizeHtml);
  const code = new URL(redirectTarget.replace(/&amp;/g, '&')).searchParams.get('code');
  assert.ok(code);

  const tokenResponse = await fetch(`${config.publicBaseUrl}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
      resource,
      code_verifier: verifier,
    }),
  });
  assert.equal(tokenResponse.status, 200);
  const tokenBody = await tokenResponse.json();
  // content:admin was requested but a regular user never gets it.
  assert.equal(tokenBody.scope, 'content:read progress:read');
  const accessToken = tokenBody.access_token;
  assert.ok(accessToken);

  const transport = new StreamableHTTPClientTransport(new URL(`${config.publicBaseUrl}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
  const client = new Client({ name: 'integration-test-client', version: '1.0.0' });
  await client.connect(transport);
  t.after(async () => {
    await client.close();
  });

  const { tools } = await client.listTools();
  const toolNames = tools.map((tool) => tool.name).sort();
  assert.deepEqual(toolNames, [
    'get_dictionary_entry',
    'get_my_learning_summary',
    'get_sources',
    'list_content',
    'search_dictionary',
  ]);

  const result = await client.callTool({ name: 'get_my_learning_summary', arguments: {} });
  assert.equal(result.isError, undefined);
  const payload = JSON.parse(result.content[0].text);
  assert.equal(payload.hasBackup, true);
  assert.equal(payload.dueItems.length, 1);
  assert.equal(payload.dueItems[0].term, 'ubiquitous');
});

// Regression coverage for the case where a site admin also registers a
// regular App account under the *same* email (e.g. to use the App
// themselves). Logging in with the admin password must never see the
// user's personal backup, and logging in with the user's own password
// must only ever see that one user's own backup — never a mix of the two,
// and never reachable purely because the emails match.
test('an admin and a regular user sharing the same email stay fully isolated from each other\'s progress:read data', async (t) => {
  const pool = createFakeMcpPool();
  const config = {
    logLevel: 'silent',
    trustProxy: false,
    corsOrigins: true,
    publicBaseUrl: 'http://placeholder',
    adminApiKey: 'a'.repeat(32),
    admin: { email: 'shared@example.com', password: 'local-test-admin-password' },
    tts: {
      provider: 'fake',
      defaultVoice: 'marin',
      maxTextLength: 2000,
      openai: { model: 'gpt-4o-mini-tts', voice: 'marin', instructions: 'Speak clearly.' },
    },
    s3: { deliveryMode: 'proxy' },
    turnstile: { secret: '' },
  };
  // Same email as the admin above, but a distinct users-table row/password.
  const userId = await seedUser(pool, { email: 'shared@example.com', password: 'reader-password-123' });
  pool.userBackups.set(userId, {
    payload: {
      exportedAt: '2026-08-02T10:00:00.000Z',
      learning_items: [{ id: 'w9', term: 'this-user-only', translation: '只屬於這個使用者', item_type: 'word' }],
      review_states: [],
      mistakes: [],
      review_logs: [],
      wordbook: [],
    },
    server_updated_at: '2026-08-02T10:00:00.000Z',
  });

  const cimdFetch = async (clientId) => ({
    client_id: clientId,
    client_name: 'Shared-Email Test Client',
    redirect_uris: [REDIRECT_URI],
  });
  const app = await buildApp({
    config,
    pool,
    storage: { async ready() {} },
    ttsProvider: new FakeTtsProvider(),
    cimdFetch,
  });
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  config.publicBaseUrl = address.replace(/\/$/, '');
  t.after(async () => {
    await app.close();
  });

  const resource = `${config.publicBaseUrl}/mcp`;

  async function authorizeAndConnect(password, loginAs) {
    const { verifier, challenge } = createPkcePair();
    const authorizePost = await fetch(`${config.publicBaseUrl}/oauth/authorize`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: CLIENT_ID,
        redirect_uri: REDIRECT_URI,
        resource,
        state: 'shared-email-test',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        // Deliberately request every scope; grants are still clamped per
        // principal kind regardless of what's asked for.
        scope: 'content:read content:admin progress:read',
        login_as: loginAs,
        email: 'shared@example.com',
        password,
      }),
    });
    assert.equal(authorizePost.status, 200);
    const authorizeHtml = await authorizePost.text();
    const [, redirectTarget] = /content="0;url=([^"]+)"/.exec(authorizeHtml);
    const code = new URL(redirectTarget.replace(/&amp;/g, '&')).searchParams.get('code');

    const tokenResponse = await fetch(`${config.publicBaseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT_URI,
        resource,
        code_verifier: verifier,
      }),
    });
    assert.equal(tokenResponse.status, 200);
    const tokenBody = await tokenResponse.json();

    const transport = new StreamableHTTPClientTransport(new URL(`${config.publicBaseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${tokenBody.access_token}` } },
    });
    const client = new Client({ name: 'shared-email-test-client', version: '1.0.0' });
    await client.connect(transport);
    t.after(async () => {
      await client.close();
    });
    return { scope: tokenBody.scope, client };
  }

  // 1. Logging in with the ADMIN password never grants progress:read, and
  //    the personal-progress tool never even appears in tools/list.
  const admin = await authorizeAndConnect('local-test-admin-password', 'admin');
  assert.equal(admin.scope, 'content:read content:admin');
  const adminTools = (await admin.client.listTools()).tools.map((tool) => tool.name);
  assert.ok(!adminTools.includes('get_my_learning_summary'));

  // 2. Logging in with the USER's own password only ever grants that
  //    user's own data, scoped by their real user id — never the admin's.
  const user = await authorizeAndConnect('reader-password-123', 'user');
  assert.equal(user.scope, 'content:read progress:read');
  const summaryResult = await user.client.callTool({ name: 'get_my_learning_summary', arguments: {} });
  const summary = JSON.parse(summaryResult.content[0].text);
  assert.equal(summary.hasBackup, true);
  assert.equal(summary.totals.learningItems, 1);
});

// The exact scenario a real admin reported: their admin credentials and
// their own regular App account share the identical email AND password.
// Before login_as existed, admin verification ran unconditionally first,
// so this exact combination could only ever resolve to admin — an AI tool
// connecting via MCP would only ever see admin_dashboard-style system
// totals and could never reach the user's own progress data, no matter
// what the person actually wanted. This proves login_as fixes it end to
// end over the real MCP wire protocol: identical credentials, different
// declared identity, correctly different tools and different data.
test('with byte-identical admin/user credentials, login_as alone decides which tools and data an MCP client sees', async (t) => {
  const pool = createFakeMcpPool();
  const SHARED_EMAIL = 'both@example.com';
  const SHARED_PASSWORD = 'identical-password-123';
  const config = {
    logLevel: 'silent',
    trustProxy: false,
    corsOrigins: true,
    publicBaseUrl: 'http://placeholder',
    adminApiKey: 'a'.repeat(32),
    admin: { email: SHARED_EMAIL, password: SHARED_PASSWORD },
    tts: {
      provider: 'fake',
      defaultVoice: 'marin',
      maxTextLength: 2000,
      openai: { model: 'gpt-4o-mini-tts', voice: 'marin', instructions: 'Speak clearly.' },
    },
    s3: { deliveryMode: 'proxy' },
    turnstile: { secret: '' },
  };
  const userId = await seedUser(pool, { email: SHARED_EMAIL, password: SHARED_PASSWORD });
  pool.userBackups.set(userId, {
    payload: {
      exportedAt: '2026-08-02T10:00:00.000Z',
      learning_items: [{ id: 'w1', term: 'identical-creds-user', translation: '這位使用者', item_type: 'word' }],
      review_states: [],
      mistakes: [],
      review_logs: [],
      wordbook: [],
    },
    server_updated_at: '2026-08-02T10:00:00.000Z',
  });

  const cimdFetch = async (clientId) => ({
    client_id: clientId,
    client_name: 'Identical Credentials Test Client',
    redirect_uris: [REDIRECT_URI],
  });
  const app = await buildApp({
    config,
    pool,
    storage: { async ready() {} },
    ttsProvider: new FakeTtsProvider(),
    cimdFetch,
  });
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  config.publicBaseUrl = address.replace(/\/$/, '');
  t.after(async () => {
    await app.close();
  });

  const resource = `${config.publicBaseUrl}/mcp`;

  async function authorizeAndConnect(loginAs) {
    const { verifier, challenge } = createPkcePair();
    const authorizePost = await fetch(`${config.publicBaseUrl}/oauth/authorize`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: CLIENT_ID,
        redirect_uri: REDIRECT_URI,
        resource,
        state: 'identical-creds-test',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        scope: 'content:read content:admin progress:read',
        login_as: loginAs,
        email: SHARED_EMAIL,
        password: SHARED_PASSWORD,
      }),
    });
    assert.equal(authorizePost.status, 200);
    const authorizeHtml = await authorizePost.text();
    const [, redirectTarget] = /content="0;url=([^"]+)"/.exec(authorizeHtml);
    const code = new URL(redirectTarget.replace(/&amp;/g, '&')).searchParams.get('code');

    const tokenResponse = await fetch(`${config.publicBaseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT_URI,
        resource,
        code_verifier: verifier,
      }),
    });
    assert.equal(tokenResponse.status, 200);
    const tokenBody = await tokenResponse.json();

    const transport = new StreamableHTTPClientTransport(new URL(`${config.publicBaseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${tokenBody.access_token}` } },
    });
    const client = new Client({ name: 'identical-creds-test-client', version: '1.0.0' });
    await client.connect(transport);
    t.after(async () => {
      await client.close();
    });
    return { scope: tokenBody.scope, client };
  }

  const admin = await authorizeAndConnect('admin');
  assert.equal(admin.scope, 'content:read content:admin');
  const adminToolNames = (await admin.client.listTools()).tools.map((tool) => tool.name).sort();
  assert.ok(adminToolNames.includes('admin_dashboard'));
  assert.ok(!adminToolNames.includes('get_my_learning_summary'));

  const user = await authorizeAndConnect('user');
  assert.equal(user.scope, 'content:read progress:read');
  const userToolNames = (await user.client.listTools()).tools.map((tool) => tool.name).sort();
  assert.ok(userToolNames.includes('get_my_learning_summary'));
  assert.ok(!userToolNames.includes('admin_dashboard'));
  const summaryResult = await user.client.callTool({ name: 'get_my_learning_summary', arguments: {} });
  const summary = JSON.parse(summaryResult.content[0].text);
  assert.equal(summary.hasBackup, true);
  assert.equal(summary.totals.learningItems, 1);
});
