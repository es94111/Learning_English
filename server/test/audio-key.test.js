import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createAudioCacheKey,
  normalizeSpeechText,
  sha256Hex,
} from '../src/audio-key.js';

test('normalizes Unicode and repeated whitespace before hashing', () => {
  assert.equal(normalizeSpeechText('  Ｈello   world  '), 'Hello world');
  const first = createAudioCacheKey({
    text: 'Hello   world',
    provider: 'openai',
    model: 'gpt-4o-mini-tts',
    voice: 'marin',
    instructions: 'Clear.',
  });
  const second = createAudioCacheKey({
    text: ' Hello world ',
    provider: 'openai',
    model: 'gpt-4o-mini-tts',
    voice: 'marin',
    instructions: 'Clear.',
  });
  assert.equal(first.id, second.id);
  assert.equal(first.textHash, sha256Hex('Hello world'));
});

test('changes cache identity when the voice changes', () => {
  const shared = {
    text: 'A useful sentence.',
    provider: 'openai',
    model: 'gpt-4o-mini-tts',
    instructions: 'Clear.',
  };
  const marin = createAudioCacheKey({ ...shared, voice: 'marin' });
  const cedar = createAudioCacheKey({ ...shared, voice: 'cedar' });
  assert.notEqual(marin.id, cedar.id);
  assert.equal(marin.textHash, cedar.textHash);
});
