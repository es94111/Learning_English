import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

import { buildApp } from '../src/app.js';
import { FakeTtsProvider } from '../src/tts-provider.js';
import { createFakeMcpPool } from './helpers/mcp-fake-pool.js';

const CLIENT_ID = 'https://mcp-client.example.com/.well-known/client.json';
const REDIRECT_URI = 'https://mcp-client.example.com/oauth/callback';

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
