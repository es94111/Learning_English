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

test('requires a voice for the kokoro provider and applies KOKORO_* defaults', () => {
  assert.throws(
    () => loadConfig({ ...base, TTS_PROVIDER: 'kokoro' }),
    /KOKORO_VOICE/,
  );
  const config = loadConfig({
    ...base,
    TTS_PROVIDER: 'kokoro',
    KOKORO_VOICE: 'af_bella',
  });
  assert.equal(config.tts.provider, 'kokoro');
  assert.equal(config.tts.kokoro.baseUrl, 'http://localhost:8880/v1');
  assert.equal(config.tts.kokoro.model, 'kokoro');
  assert.equal(config.tts.kokoro.voice, 'af_bella');
  assert.equal(config.tts.kokoro.responseFormat, 'mp3');
  assert.equal(config.tts.kokoro.speed, 1);
  assert.equal(config.tts.kokoro.proxyUrl, '');
  assert.equal(config.tts.defaultVoice, 'af_bella');
});

test('TTS_VOICE_SLOT pins defaultVoice independently of the active provider voice', () => {
  const config = loadConfig({
    ...base,
    TTS_PROVIDER: 'kokoro',
    KOKORO_VOICE: 'af_bella',
    TTS_VOICE_SLOT: 'marin',
  });
  assert.equal(config.tts.kokoro.voice, 'af_bella');
  assert.equal(config.tts.defaultVoice, 'marin');
  assert.deepEqual(config.tts.resolveVoices, ['marin']);
});

test('resolveVoices defaults to just defaultVoice when no aliases are set', () => {
  const config = loadConfig({
    ...base,
    TTS_PROVIDER: 'kokoro',
    KOKORO_VOICE: 'af_bella',
  });
  assert.deepEqual(config.tts.resolveVoices, ['af_bella']);
});

test('TTS_VOICE_SLOT_ALIASES adds extra voice slots that stay resolvable', () => {
  const config = loadConfig({
    ...base,
    TTS_PROVIDER: 'elevenlabs',
    ELEVENLABS_API_KEY: 'eleven-key',
    ELEVENLABS_VOICE_ID: 'pFZP5JQG7iQjIQuC4Bku',
    TTS_VOICE_SLOT_ALIASES: ' af_heart , , marin ',
  });
  assert.equal(config.tts.defaultVoice, 'pFZP5JQG7iQjIQuC4Bku');
  assert.deepEqual(config.tts.resolveVoices, [
    'pFZP5JQG7iQjIQuC4Bku',
    'af_heart',
    'marin',
  ]);
});

test('TTS_VOICE_SLOT_ALIASES does not duplicate defaultVoice in resolveVoices', () => {
  const config = loadConfig({
    ...base,
    TTS_PROVIDER: 'kokoro',
    KOKORO_VOICE: 'af_bella',
    TTS_VOICE_SLOT_ALIASES: 'af_bella,marin',
  });
  assert.deepEqual(config.tts.resolveVoices, ['af_bella', 'marin']);
});

test('reads KOKORO_PROXY_URL for routing through a SOCKS5/HTTP proxy sidecar', () => {
  const config = loadConfig({
    ...base,
    TTS_PROVIDER: 'kokoro',
    KOKORO_VOICE: 'af_bella',
    KOKORO_PROXY_URL: 'http://tailscale.zeabur.internal:1055',
  });
  assert.equal(config.tts.kokoro.proxyUrl, 'http://tailscale.zeabur.internal:1055');
});

test('clamps KOKORO_SPEED into the 0.25-4.0 range', () => {
  const tooFast = loadConfig({
    ...base,
    TTS_PROVIDER: 'kokoro',
    KOKORO_VOICE: 'af_bella',
    KOKORO_SPEED: '10',
  });
  assert.equal(tooFast.tts.kokoro.speed, 4);
  const custom = loadConfig({
    ...base,
    TTS_PROVIDER: 'kokoro',
    KOKORO_VOICE: 'af_bella',
    KOKORO_SPEED: '1.3',
  });
  assert.equal(custom.tts.kokoro.speed, 1.3);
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
