import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeKokoroOptions, KOKORO_DEFAULT_OPTIONS } from '../src/kokoro-options.js';

test('normalizeKokoroOptions falls back to the default volumeMultiplier when null or empty', () => {
  assert.equal(
    normalizeKokoroOptions({ volumeMultiplier: null }).volumeMultiplier,
    KOKORO_DEFAULT_OPTIONS.volumeMultiplier,
  );
  assert.equal(
    normalizeKokoroOptions({ volumeMultiplier: '' }).volumeMultiplier,
    KOKORO_DEFAULT_OPTIONS.volumeMultiplier,
  );
  assert.equal(
    normalizeKokoroOptions({ volumeMultiplier: undefined }).volumeMultiplier,
    KOKORO_DEFAULT_OPTIONS.volumeMultiplier,
  );
});

test('normalizeKokoroOptions keeps an explicit volumeMultiplier of 0', () => {
  assert.equal(normalizeKokoroOptions({ volumeMultiplier: 0 }).volumeMultiplier, 0);
});
