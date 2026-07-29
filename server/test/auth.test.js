import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createOpaqueToken,
  hashPassword,
  hashToken,
  isValidEmail,
  normalizeEmail,
  verifyPassword,
} from '../src/auth.js';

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

