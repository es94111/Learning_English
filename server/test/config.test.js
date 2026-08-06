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
  assert.equal(config.tts.kokoro.downloadFormat, '');
  assert.equal(config.tts.kokoro.speed, 1);
  assert.equal(config.tts.kokoro.stream, true);
  assert.equal(config.tts.kokoro.returnDownloadLink, false);
  assert.equal(config.tts.kokoro.langCode, '');
  assert.equal(config.tts.kokoro.volumeMultiplier, 1);
  assert.equal(config.tts.kokoro.normalizationOptions.normalize, true);
  assert.equal(config.tts.kokoro.proxyUrl, '');
  assert.equal(config.tts.defaultVoice, 'af_bella');
});

test('requires an API key for the openai-compatible provider and applies OPENAI_COMPAT_* defaults', () => {
  assert.throws(
    () => loadConfig({ ...base, TTS_PROVIDER: 'openai-compatible' }),
    /OPENAI_COMPAT_API_KEY/,
  );
  const config = loadConfig({
    ...base,
    TTS_PROVIDER: 'openai-compatible',
    OPENAI_COMPAT_API_KEY: 'compat-key',
    OPENAI_COMPAT_BASE_URL: 'https://compat.example.com/v1/',
  });
  assert.equal(config.tts.provider, 'openai-compatible');
  // baseUrl 結尾的斜線會被移除
  assert.equal(config.tts.openaiCompat.baseUrl, 'https://compat.example.com/v1');
  assert.equal(config.tts.openaiCompat.model, 'gpt-4o-mini-tts');
  assert.equal(config.tts.openaiCompat.voice, 'marin');
  assert.equal(config.tts.defaultVoice, 'marin');
});

test('requires an API key and voice for the google provider', () => {
  assert.throws(
    () => loadConfig({ ...base, TTS_PROVIDER: 'google' }),
    /GOOGLE_TTS_API_KEY/,
  );
  assert.throws(
    () =>
      loadConfig({
        ...base,
        TTS_PROVIDER: 'google',
        GOOGLE_TTS_API_KEY: 'google-key',
      }),
    /GOOGLE_TTS_VOICE/,
  );
  const config = loadConfig({
    ...base,
    TTS_PROVIDER: 'google',
    GOOGLE_TTS_API_KEY: 'google-key',
    GOOGLE_TTS_VOICE: 'en-US-Chirp3-HD-Aoede',
  });
  assert.equal(config.tts.provider, 'google');
  assert.equal(
    config.tts.google.baseUrl,
    'https://texttospeech.googleapis.com/v1beta1',
  );
  assert.equal(config.tts.google.voice, 'en-US-Chirp3-HD-Aoede');
  assert.equal(config.tts.google.languageCode, 'en-US');
  assert.equal(config.tts.google.model, '');
  assert.equal(config.tts.defaultVoice, 'en-US-Chirp3-HD-Aoede');
});

test('requires an API key for the gemini provider and applies GEMINI_* defaults', () => {
  assert.throws(
    () => loadConfig({ ...base, TTS_PROVIDER: 'gemini' }),
    /GEMINI_API_KEY/,
  );
  const config = loadConfig({
    ...base,
    TTS_PROVIDER: 'gemini',
    GEMINI_API_KEY: 'gemini-key',
    GEMINI_TTS_VOICE: 'Kore',
  });
  assert.equal(config.tts.provider, 'gemini');
  assert.equal(
    config.tts.gemini.baseUrl,
    'https://generativelanguage.googleapis.com/v1beta',
  );
  assert.equal(config.tts.gemini.model, 'gemini-3.1-flash-tts-preview');
  assert.equal(config.tts.gemini.voice, 'Kore');
  assert.match(config.tts.gemini.instructions, /American English/);
  assert.equal(config.tts.defaultVoice, 'Kore');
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

test('reads the Kokoro-FastAPI Web/API options from environment variables', () => {
  const config = loadConfig({
    ...base,
    TTS_PROVIDER: 'kokoro',
    KOKORO_VOICE: 'af_bella',
    KOKORO_RESPONSE_FORMAT: 'wav',
    KOKORO_DOWNLOAD_FORMAT: 'flac',
    KOKORO_STREAM: 'false',
    KOKORO_RETURN_DOWNLOAD_LINK: 'true',
    KOKORO_LANG_CODE: 'a',
    KOKORO_VOLUME_MULTIPLIER: '1.25',
    KOKORO_NORMALIZATION_OPTIONS: JSON.stringify({
      normalize: false,
      unit_normalization: true,
    }),
  });
  assert.equal(config.tts.kokoro.responseFormat, 'wav');
  assert.equal(config.tts.kokoro.downloadFormat, 'flac');
  assert.equal(config.tts.kokoro.stream, false);
  assert.equal(config.tts.kokoro.returnDownloadLink, true);
  assert.equal(config.tts.kokoro.langCode, 'a');
  assert.equal(config.tts.kokoro.volumeMultiplier, 1.25);
  assert.deepEqual(config.tts.kokoro.normalizationOptions, {
    normalize: false,
    unitNormalization: true,
    urlNormalization: true,
    emailNormalization: true,
    optionalPluralizationNormalization: true,
    phoneNormalization: true,
    replaceRemainingSymbols: true,
  });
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
