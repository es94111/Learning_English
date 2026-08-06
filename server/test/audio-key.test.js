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

test('omitting speed and passing the default speed (1) produce the same id, keeping existing cache entries valid', () => {
  const shared = {
    text: 'A useful sentence.',
    provider: 'kokoro',
    model: 'kokoro',
    voice: 'af_bella',
    instructions: '',
  };
  const omitted = createAudioCacheKey(shared);
  const explicitDefault = createAudioCacheKey({ ...shared, speed: 1 });
  assert.equal(omitted.id, explicitDefault.id);
});

test('a non-default speed changes the cache identity', () => {
  const shared = {
    text: 'A useful sentence.',
    provider: 'kokoro',
    model: 'kokoro',
    voice: 'af_bella',
    instructions: '',
  };
  const normal = createAudioCacheKey({ ...shared, speed: 1 });
  const fast = createAudioCacheKey({ ...shared, speed: 1.3 });
  assert.notEqual(normal.id, fast.id);
  assert.equal(normal.textHash, fast.textHash);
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

test('changes cache identity when provider voice changes behind a stable lookup slot', () => {
  const shared = {
    text: 'A useful sentence.',
    provider: 'kokoro',
    model: 'kokoro',
    voice: 'marin',
    instructions: '',
  };
  const bella = createAudioCacheKey({ ...shared, providerVoice: 'af_bella' });
  const heart = createAudioCacheKey({ ...shared, providerVoice: 'af_heart' });
  assert.notEqual(bella.id, heart.id);
  assert.equal(bella.textHash, heart.textHash);
});

test('changes cache identity for Kokoro generation options that affect audio', () => {
  const shared = {
    text: 'A useful sentence.',
    provider: 'kokoro',
    model: 'kokoro',
    voice: 'af_bella',
    instructions: '',
    stream: true,
    langCode: '',
    volumeMultiplier: 1,
    normalizationOptions: {
      normalize: true,
      unitNormalization: false,
      urlNormalization: true,
      emailNormalization: true,
      optionalPluralizationNormalization: true,
      phoneNormalization: true,
      replaceRemainingSymbols: true,
    },
  };
  const normal = createAudioCacheKey(shared);
  const nonStreaming = createAudioCacheKey({ ...shared, stream: false });
  const british = createAudioCacheKey({ ...shared, langCode: 'b' });
  const louder = createAudioCacheKey({ ...shared, volumeMultiplier: 1.2 });
  const unnormalized = createAudioCacheKey({
    ...shared,
    normalizationOptions: { ...shared.normalizationOptions, normalize: false },
  });
  assert.notEqual(normal.id, nonStreaming.id);
  assert.notEqual(normal.id, british.id);
  assert.notEqual(normal.id, louder.id);
  assert.notEqual(normal.id, unnormalized.id);
});
