import assert from 'node:assert/strict';
import test from 'node:test';

import { loadConfig } from '../src/config.js';

const base = {
  DATABASE_URL: 'postgresql://example',
  S3_ENDPOINT: 'http://minio:9000',
  S3_ACCESS_KEY_ID: 'access',
  S3_SECRET_ACCESS_KEY: 'secret',
  ADMIN_API_KEY: 'a'.repeat(32),
  TTS_PROVIDER: 'fake',
};

test('loads a safe local fake-provider configuration', () => {
  const config = loadConfig(base);
  assert.equal(config.port, 8080);
  assert.equal(config.tts.provider, 'fake');
  assert.equal(config.s3.deliveryMode, 'proxy');
  assert.equal(config.turnstile.secret, '');
});

test('reads TURNSTILE_SECRET into config.turnstile.secret when set', () => {
  const config = loadConfig({ ...base, TURNSTILE_SECRET: 'a-turnstile-secret' });
  assert.equal(config.turnstile.secret, 'a-turnstile-secret');
});

test('requires an OpenAI key only for the OpenAI provider', () => {
  assert.throws(
    () => loadConfig({ ...base, TTS_PROVIDER: 'openai' }),
    /OPENAI_API_KEY/,
  );
  const config = loadConfig({
    ...base,
    TTS_PROVIDER: 'openai',
    OPENAI_API_KEY: 'test-key',
  });
  assert.equal(config.tts.openai.model, 'gpt-4o-mini-tts');
});

test('requires ElevenLabs API key and voice id for the elevenlabs provider', () => {
  assert.throws(
    () => loadConfig({ ...base, TTS_PROVIDER: 'elevenlabs' }),
    /ELEVENLABS_API_KEY/,
  );
  assert.throws(
    () =>
      loadConfig({
        ...base,
        TTS_PROVIDER: 'elevenlabs',
        ELEVENLABS_API_KEY: 'eleven-key',
      }),
    /ELEVENLABS_VOICE_ID/,
  );
  const config = loadConfig({
    ...base,
    TTS_PROVIDER: 'elevenlabs',
    ELEVENLABS_API_KEY: 'eleven-key',
    ELEVENLABS_VOICE_ID: 'JBFqnCBsd6RMkjVDRZzb',
  });
  assert.equal(config.tts.provider, 'elevenlabs');
  assert.equal(config.tts.elevenlabs.model, 'eleven_multilingual_v2');
  assert.equal(config.tts.elevenlabs.voice, 'JBFqnCBsd6RMkjVDRZzb');
  assert.equal(config.tts.elevenlabs.outputFormat, 'mp3_44100_128');
  assert.equal(config.tts.elevenlabs.voiceSettings, null);
  assert.equal(
    config.tts.defaultVoice,
    'JBFqnCBsd6RMkjVDRZzb',
  );
});

test('rejects an invalid ELEVENLABS_VOICE_SETTINGS JSON', () => {
  assert.throws(
    () =>
      loadConfig({
        ...base,
        TTS_PROVIDER: 'elevenlabs',
        ELEVENLABS_API_KEY: 'eleven-key',
        ELEVENLABS_VOICE_ID: 'JBFqnCBsd6RMkjVDRZzb',
        ELEVENLABS_VOICE_SETTINGS: 'not-json',
      }),
    /ELEVENLABS_VOICE_SETTINGS/,
  );
});

test('requires a public S3 endpoint for presigned delivery', () => {
  assert.throws(
    () => loadConfig({ ...base, AUDIO_DELIVERY_MODE: 'presigned' }),
    /S3_PUBLIC_ENDPOINT/,
  );
});
