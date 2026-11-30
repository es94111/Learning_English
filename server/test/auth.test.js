import assert from 'node:assert/strict';
import test from 'node:test';

import {
  bearerToken,
  createOpaqueToken,
  hashPassword,
  hashToken,
  isValidEmail,
  normalizeEmail,
  secureEqual,
  verifyPassword,
} from '../src/auth.js';

test('credential comparison preserves exact UTF-8 bytes and length', () => {
  assert.equal(secureEqual('安全密碼', '安全密碼'), true);
  assert.equal(secureEqual('安全密碼', '安全密文'), false);
  assert.equal(secureEqual('credential\0', 'credential'), false);
});

test('bearer authentication accepts one nonempty token', () => {
  const read = (authorization) => bearerToken({ headers: { authorization } });
  assert.equal(read('bEaReR  token_123'), 'token_123');
  assert.equal(read('Bearer '), null);
  assert.equal(read('Bearer token extra'), null);
  assert.equal(read('Bearer token_123 '), null);
  assert.equal(read('Bearer token_123\n'), null);
  assert.equal(read(undefined), null);
});

test('password hashes are salted and reject the wrong password', async () => {
  const first = await hashPassword('correct horse battery staple');
  const second = await hashPassword('correct horse battery staple');
  assert.notEqual(first, second);
  assert.equal(
    await verifyPassword('correct horse battery staple', first),
    true,
  );
  assert.equal(await verifyPassword('wrong password', first), false);
});

test('session tokens are opaque and only their digest needs storage', () => {
  const token = createOpaqueToken();
  assert.ok(token.length >= 40);
  assert.notEqual(hashToken(token), token);
  assert.equal(hashToken(token), hashToken(token));
});

test('emails are normalized before validation', () => {
  const email = normalizeEmail('  Learner@Example.COM ');
  assert.equal(email, 'learner@example.com');
  assert.equal(isValidEmail(email), true);
  assert.equal(isValidEmail('not-an-email'), false);
});

