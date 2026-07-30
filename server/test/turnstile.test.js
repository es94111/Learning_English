import assert from 'node:assert/strict';
import test from 'node:test';

import { verifyTurnstileToken } from '../src/turnstile.js';

test('returns false without calling fetch when the token is missing', async () => {
  let called = false;
  const result = await verifyTurnstileToken({
    secret: 'secret',
    token: '',
    fetchImpl: async () => {
      called = true;
      return new Response('{}', { status: 200 });
    },
  });
  assert.equal(result, false);
  assert.equal(called, false);
});

test('posts the canonical siteverify request', async () => {
  let captured;
  await verifyTurnstileToken({
    secret: 'server-secret',
    token: 'client-token',
    remoteip: '203.0.113.5',
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    },
  });
  assert.equal(
    captured.url,
    'https://challenges.cloudflare.com/turnstile/v0/siteverify',
  );
  assert.equal(captured.options.method, 'POST');
  const body = new URLSearchParams(captured.options.body);
  assert.equal(body.get('secret'), 'server-secret');
  assert.equal(body.get('response'), 'client-token');
  assert.equal(body.get('remoteip'), '203.0.113.5');
});

test('returns true when siteverify reports success', async () => {
  const result = await verifyTurnstileToken({
    secret: 'secret',
    token: 'token',
    fetchImpl: async () =>
      new Response(JSON.stringify({ success: true }), { status: 200 }),
  });
  assert.equal(result, true);
});

test('returns false when siteverify reports failure', async () => {
  const result = await verifyTurnstileToken({
    secret: 'secret',
    token: 'token',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({ success: false, 'error-codes': ['invalid-input-response'] }),
        { status: 200 },
      ),
  });
  assert.equal(result, false);
});

test('fails closed on a non-2xx response', async () => {
  const result = await verifyTurnstileToken({
    secret: 'secret',
    token: 'token',
    fetchImpl: async () => new Response('server error', { status: 500 }),
  });
  assert.equal(result, false);
});

test('fails closed on a non-JSON response body', async () => {
  const result = await verifyTurnstileToken({
    secret: 'secret',
    token: 'token',
    fetchImpl: async () => new Response('not json', { status: 200 }),
  });
  assert.equal(result, false);
});

test('fails closed on a network error', async () => {
  const result = await verifyTurnstileToken({
    secret: 'secret',
    token: 'token',
    fetchImpl: async () => {
      throw new Error('network down');
    },
  });
  assert.equal(result, false);
});
