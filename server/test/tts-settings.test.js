import assert from 'node:assert/strict';
import test from 'node:test';

import { buildApp } from '../src/app.js';
import { FakeTtsProvider } from '../src/tts-provider.js';
import {
  buildEffectiveTts,
  maskApiKey,
  parseApiKeys,
  TtsManager,
  validateTtsSettingsUpdate,
} from '../src/tts-settings.js';

function envTts() {
  return {
    provider: 'openai',
    defaultVoice: 'marin',
    maxTextLength: 2000,
    openai: {
      apiKey: 'env-openai-key',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini-tts',
      voice: 'marin',
      instructions: 'Speak clearly.',
    },
    openaiCompat: {
      apiKey: 'env-openai-compat-key',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini-tts',
      voice: 'marin',
    },
    elevenlabs: {
      apiKey: 'env-elevenlabs-key',
      apiKeys: ['env-extra-key'],
      baseUrl: 'https://api.elevenlabs.io/v1',
      model: 'eleven_multilingual_v2',
      voice: 'env_voice_id',
      outputFormat: 'mp3_44100_128',
      voiceSettings: null,
    },
    kokoro: {
      baseUrl: 'http://localhost:8880/v1',
      apiKey: '',
      model: 'kokoro',
      voice: 'af_bella',
      responseFormat: 'mp3',
      downloadFormat: '',
      speed: 1,
      stream: true,
      returnDownloadLink: false,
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
      proxyUrl: '',
    },
    google: {
      apiKey: 'env-google-key',
      model: 'chirp3-hd',
      voice: 'en-US-Chirp3-HD-Aoede',
      languageCode: 'en-US',
    },
    gemini: {
      apiKey: 'env-gemini-key',
      model: 'gemini-3.1-flash-tts-preview',
      voice: 'Kore',
      instructions: 'Speak clearly.',
    },
  };
}

test('buildEffectiveTts falls back to environment values when the DB row is empty', () => {
  const merged = buildEffectiveTts(envTts(), null);
  assert.equal(merged.provider, 'openai');
  assert.equal(merged.openai.apiKey, 'env-openai-key');
  assert.equal(merged.openai.model, 'gpt-4o-mini-tts');
  assert.equal(merged.elevenlabs.model, 'eleven_multilingual_v2');
  assert.equal(merged.kokoro.baseUrl, 'http://localhost:8880/v1');
  // defaultVoice 是查詢端標籤/快取鍵，不隨 DB provider 切換而變
  assert.equal(merged.defaultVoice, 'marin');
});

test('buildEffectiveTts prefers DB values and falls back per field', () => {
  const merged = buildEffectiveTts(
    envTts(),
    {
      provider: 'elevenlabs',
      openai_api_key: 'db-openai-key',
      openai_model: '',
      openai_voice: 'db-openai-voice',
      elevenlabs_api_key: 'db-elevenlabs-key',
      elevenlabs_model: 'eleven_turbo_v2_5',
      elevenlabs_voice: 'db_voice_id',
      kokoro_base_url: 'http://kokoro.local:8880/v1',
      kokoro_api_key: '',
      kokoro_model: '',
      kokoro_voice: 'am_michael',
      kokoro_response_format: 'wav',
      kokoro_download_format: 'flac',
      kokoro_speed: '1.25',
      kokoro_stream: 'false',
      kokoro_return_download_link: 'true',
      kokoro_lang_code: 'a',
      kokoro_volume_multiplier: '1.2',
      kokoro_normalization_options: JSON.stringify({
        normalize: false,
        unitNormalization: true,
      }),
    },
  );
  assert.equal(merged.provider, 'elevenlabs');
  assert.equal(merged.openai.apiKey, 'db-openai-key');
  // DB 留空 → 沿用環境變數
  assert.equal(merged.openai.model, 'gpt-4o-mini-tts');
  assert.equal(merged.openai.voice, 'db-openai-voice');
  assert.equal(merged.elevenlabs.model, 'eleven_turbo_v2_5');
  assert.equal(merged.kokoro.baseUrl, 'http://kokoro.local:8880/v1');
  assert.equal(merged.kokoro.apiKey, '');
  assert.equal(merged.kokoro.voice, 'am_michael');
  assert.equal(merged.kokoro.responseFormat, 'wav');
  assert.equal(merged.kokoro.downloadFormat, 'flac');
  assert.equal(merged.kokoro.speed, 1.25);
  // DB 沒填 kokoro_word_speed/kokoro_example_speed → 沿用共用的 speed
  assert.equal(merged.kokoro.wordSpeed, 1.25);
  assert.equal(merged.kokoro.exampleSpeed, 1.25);
  assert.equal(merged.kokoro.stream, false);
  assert.equal(merged.kokoro.returnDownloadLink, true);
  assert.equal(merged.kokoro.langCode, 'a');
  assert.equal(merged.kokoro.volumeMultiplier, 1.2);
  assert.equal(merged.kokoro.normalizationOptions.normalize, false);
  assert.equal(merged.kokoro.normalizationOptions.unitNormalization, true);
});

test('buildEffectiveTts prefers explicit DB word/example speeds over the shared speed', () => {
  const merged = buildEffectiveTts(envTts(), {
    kokoro_speed: '1.0',
    kokoro_word_speed: '0.8',
    kokoro_example_speed: '1.15',
  });
  assert.equal(merged.kokoro.speed, 1.0);
  assert.equal(merged.kokoro.wordSpeed, 0.8);
  assert.equal(merged.kokoro.exampleSpeed, 1.15);
});

test('buildEffectiveTts ignores unknown DB provider values', () => {
  const merged = buildEffectiveTts(envTts(), { provider: 'not-a-provider' });
  assert.equal(merged.provider, 'openai');
});

test('buildEffectiveTts merges DB values for the new providers', () => {
  const merged = buildEffectiveTts(
    envTts(),
    {
      provider: 'google',
      openai_compat_base_url: 'https://compat.example.com/v1',
      openai_compat_api_key: 'db-compat-key',
      openai_compat_model: '',
      openai_compat_voice: 'nova',
      google_api_key: 'db-google-key',
      google_model: 'gemini-tts',
      google_voice: 'en-US-Chirp3-HD-Kore',
      google_language_code: 'en-GB',
      gemini_api_key: 'db-gemini-key',
      gemini_model: 'gemini-2.5-flash-preview-tts',
      gemini_voice: 'Puck',
    },
  );
  assert.equal(merged.provider, 'google');
  assert.equal(merged.openaiCompat.baseUrl, 'https://compat.example.com/v1');
  assert.equal(merged.openaiCompat.apiKey, 'db-compat-key');
  // DB 留空 → 沿用環境變數
  assert.equal(merged.openaiCompat.model, 'gpt-4o-mini-tts');
  assert.equal(merged.openaiCompat.voice, 'nova');
  assert.equal(merged.google.apiKey, 'db-google-key');
  assert.equal(merged.google.model, 'gemini-tts');
  assert.equal(merged.google.voice, 'en-US-Chirp3-HD-Kore');
  assert.equal(merged.google.languageCode, 'en-GB');
  assert.equal(merged.gemini.apiKey, 'db-gemini-key');
  assert.equal(merged.gemini.model, 'gemini-2.5-flash-preview-tts');
  assert.equal(merged.gemini.voice, 'Puck');
  // instructions 只來自環境變數，不隨網頁設定變動
  assert.equal(merged.gemini.instructions, 'Speak clearly.');
});

test('buildEffectiveTts parses DB elevenlabs_api_keys and falls back to env', () => {
  // DB 有值 → 使用 DB 的逗號分隔金鑰
  const withDb = buildEffectiveTts(envTts(), {
    elevenlabs_api_keys: ' db-key-1 , db-key-1 , db-key-2 ',
  });
  assert.deepEqual(withDb.elevenlabs.apiKeys, ['db-key-1', 'db-key-2']);

  // DB 留空 → 沿用環境變數 apiKeys
  const fromEnv = buildEffectiveTts(envTts(), {
    elevenlabs_api_keys: '',
  });
  assert.deepEqual(fromEnv.elevenlabs.apiKeys, ['env-extra-key']);
});

test('parseApiKeys returns deduplicated non-empty keys or null on invalid/empty input', () => {
  assert.deepEqual(parseApiKeys(' a , b , a , c '), ['a', 'b', 'c']);
  // 留空視為「沿用環境變數」→ null
  assert.equal(parseApiKeys(''), null);
  assert.equal(parseApiKeys('  '), null);
  assert.equal(parseApiKeys(null), null);
  assert.equal(parseApiKeys(undefined), null);
  assert.equal(parseApiKeys(42), null);
});

test('maskApiKey only exposes the last four characters', () => {
  assert.equal(maskApiKey('sk-abcdef123456'), '••••3456');
  assert.equal(maskApiKey('ab'), '••••');
  assert.equal(maskApiKey(''), '');
  assert.equal(maskApiKey(null), '');
});

test('validateTtsSettingsUpdate accepts a full update and normalizes strings', () => {
  const update = validateTtsSettingsUpdate({
    provider: 'kokoro',
    openai: { apiKey: '  new-key  ', model: 'gpt-4o-tts', voice: 'nova' },
    elevenlabs: { apiKey: '', model: '', voice: '' },
    kokoro: {
      baseUrl: 'http://kokoro.local:8880/v1',
      apiKey: '',
      model: 'kokoro',
      voice: 'am_michael',
    },
  });
  assert.equal(update.provider, 'kokoro');
  assert.deepEqual(update.columns, [
    'openai_api_key',
    'openai_model',
    'openai_voice',
    'elevenlabs_api_key',
    'elevenlabs_model',
    'elevenlabs_voice',
    'kokoro_base_url',
    'kokoro_api_key',
    'kokoro_model',
    'kokoro_voice',
  ]);
  assert.deepEqual(update.values, [
    'new-key',
    'gpt-4o-tts',
    'nova',
    '',
    '',
    '',
    'http://kokoro.local:8880/v1',
    '',
    'kokoro',
    'am_michael',
  ]);
});

test('validateTtsSettingsUpdate rejects bad providers, non-strings, and invalid base URLs', () => {
  assert.throws(() => validateTtsSettingsUpdate({ provider: 'wat' }), /provider/);
  assert.throws(
    () => validateTtsSettingsUpdate({ provider: 'openai', openai: { model: 7 } }),
    /必須是字串/,
  );
  assert.throws(
    () =>
      validateTtsSettingsUpdate({
        provider: 'kokoro',
        kokoro: { baseUrl: 'localhost:8880' },
      }),
    /http/,
  );
  assert.throws(
    () =>
      validateTtsSettingsUpdate({
        provider: 'openai',
        openai: { model: 'x'.repeat(300) },
      }),
    /不能超過/,
  );
});

test('validateTtsSettingsUpdate accepts and normalizes Kokoro Web/API options', () => {
  const update = validateTtsSettingsUpdate({
    provider: 'kokoro',
    kokoro: {
      responseFormat: ' WAV ',
      downloadFormat: 'flac',
      speed: 1.25,
      stream: false,
      returnDownloadLink: true,
      langCode: ' a ',
      volumeMultiplier: 1.2,
      normalizationOptions: {
        normalize: false,
        unitNormalization: true,
      },
    },
  });
  assert.deepEqual(update.columns, [
    'kokoro_response_format',
    'kokoro_download_format',
    'kokoro_speed',
    'kokoro_stream',
    'kokoro_return_download_link',
    'kokoro_lang_code',
    'kokoro_volume_multiplier',
    'kokoro_normalization_options',
  ]);
  assert.deepEqual(update.values, [
    'wav',
    'flac',
    '1.25',
    'false',
    'true',
    'a',
    '1.2',
    JSON.stringify({
      normalize: false,
      unitNormalization: true,
      urlNormalization: true,
      emailNormalization: true,
      optionalPluralizationNormalization: true,
      phoneNormalization: true,
      replaceRemainingSymbols: true,
    }),
  ]);
  assert.throws(
    () => validateTtsSettingsUpdate({ provider: 'kokoro', kokoro: { speed: 5 } }),
    /speed/,
  );
  assert.throws(
    () => validateTtsSettingsUpdate({ provider: 'kokoro', kokoro: { responseFormat: 'ogg' } }),
    /responseFormat/,
  );
});

test('validateTtsSettingsUpdate accepts and normalizes Kokoro word/example speed overrides', () => {
  const update = validateTtsSettingsUpdate({
    provider: 'kokoro',
    kokoro: { wordSpeed: 0.8, exampleSpeed: 1.15 },
  });
  assert.deepEqual(update.columns, ['kokoro_word_speed', 'kokoro_example_speed']);
  assert.deepEqual(update.values, ['0.8', '1.15']);
  assert.throws(
    () => validateTtsSettingsUpdate({ provider: 'kokoro', kokoro: { wordSpeed: 5 } }),
    /wordSpeed/,
  );
  assert.throws(
    () => validateTtsSettingsUpdate({ provider: 'kokoro', kokoro: { exampleSpeed: 0.1 } }),
    /exampleSpeed/,
  );
});

test('validateTtsSettingsUpdate accepts the new providers and validates their fields', () => {
  const update = validateTtsSettingsUpdate({
    provider: 'openai-compatible',
    'openai-compatible': {
      baseUrl: 'https://compat.example.com/v1',
      apiKey: 'compat-key',
      model: 'gpt-4o-mini-tts',
      voice: 'nova',
    },
    google: { apiKey: 'google-key', model: '', voice: 'en-US-Chirp3-HD-Kore', languageCode: 'en-GB' },
    gemini: { apiKey: 'gemini-key', model: 'gemini-2.5-flash-preview-tts', voice: 'Puck' },
  });
  assert.equal(update.provider, 'openai-compatible');
  assert.deepEqual(update.columns, [
    'openai_compat_base_url',
    'openai_compat_api_key',
    'openai_compat_model',
    'openai_compat_voice',
    'google_api_key',
    'google_model',
    'google_voice',
    'google_language_code',
    'gemini_api_key',
    'gemini_model',
    'gemini_voice',
  ]);
  assert.deepEqual(update.values, [
    'https://compat.example.com/v1',
    'compat-key',
    'gpt-4o-mini-tts',
    'nova',
    'google-key',
    '',
    'en-US-Chirp3-HD-Kore',
    'en-GB',
    'gemini-key',
    'gemini-2.5-flash-preview-tts',
    'Puck',
  ]);
  // openai-compatible 的 baseUrl 也要驗證 http(s) 開頭
  assert.throws(
    () =>
      validateTtsSettingsUpdate({
        provider: 'openai-compatible',
        'openai-compatible': { baseUrl: 'compat.example.com/v1' },
      }),
    /http/,
  );
});

test('TtsManager resolves, reloads, and masks settings through the public view', async () => {
  const rows = [
    {
      provider: 'openai',
      openai_api_key: 'db-openai-key',
      openai_model: '',
      openai_voice: 'nova',
      elevenlabs_api_key: '',
      elevenlabs_model: '',
      elevenlabs_voice: '',
      kokoro_base_url: '',
      kokoro_api_key: '',
      kokoro_model: '',
      kokoro_voice: '',
      updated_at: '2026-08-05T00:00:00Z',
    },
  ];
  let rowIndex = 0;
  const pool = {
    async query() {
      return { rows: [rows[rowIndex]], rowCount: 1 };
    },
  };
  const manager = new TtsManager({ envTts: envTts(), pool });
  const first = await manager.resolve();
  assert.equal(first.tts.provider, 'openai');
  assert.equal(first.tts.openai.apiKey, 'db-openai-key');
  assert.equal(first.provider.name, 'openai');

  const view = await manager.publicSettings();
  assert.equal(view.provider, 'openai');
  assert.equal(view.providerInDb, 'openai');
  assert.equal(view.openai.apiKeyStored, true);
  assert.equal(view.openai.apiKeyHint, maskApiKey('db-openai-key'));
  assert.equal(view.openai.model, 'gpt-4o-mini-tts');
  assert.equal(view.openai.modelInDb, false);
  assert.equal(view.openai.voice, 'nova');
  assert.equal(view.openai.voiceInDb, true);
  // 完整金鑰絕不出現在 public 回應
  assert.equal(JSON.stringify(view).includes('db-openai-key'), false);

  // 變更 DB 列後 reload()，下次 resolve 反映新設定
  rows[0] = { ...rows[0], provider: 'elevenlabs', elevenlabs_api_key: 'db-elevenlabs-key', elevenlabs_voice: 'db_voice_id' };
  await manager.reload();
  const second = await manager.resolve();
  assert.equal(second.tts.provider, 'elevenlabs');
  assert.equal(second.provider.name, 'elevenlabs');
  assert.equal(second.tts.elevenlabs.apiKey, 'db-elevenlabs-key');
});

function fixtures() {
  const calls = [];
  const pool = {
    async query(sql, values) {
      calls.push({ sql, values });
      return { rows: [], rowCount: 0 };
    },
  };
  const storage = { async ready() {} };
  const config = {
    logLevel: 'silent',
    trustProxy: false,
    corsOrigins: true,
    adminApiKey: 'a'.repeat(32),
    admin: { email: 'admin@example.com', password: 'local-test-admin-password' },
    tts: {
      provider: 'fake',
      defaultVoice: 'marin',
      maxTextLength: 2000,
      openai: {
        apiKey: 'env-openai-key',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4o-mini-tts',
        voice: 'marin',
        instructions: 'Speak clearly.',
      },
      openaiCompat: {
        apiKey: 'env-openai-compat-key',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4o-mini-tts',
        voice: 'marin',
      },
      elevenlabs: {
        apiKey: 'env-elevenlabs-key',
        baseUrl: 'https://api.elevenlabs.io/v1',
        model: 'eleven_multilingual_v2',
        voice: 'env_voice_id',
        outputFormat: 'mp3_44100_128',
        voiceSettings: null,
      },
      kokoro: {
        baseUrl: 'http://localhost:8880/v1',
        apiKey: '',
        model: 'kokoro',
      voice: 'af_bella',
      responseFormat: 'mp3',
      downloadFormat: '',
      speed: 1,
      stream: true,
      returnDownloadLink: false,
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
      proxyUrl: '',
      },
      google: {
        apiKey: 'env-google-key',
        model: 'chirp3-hd',
        voice: 'en-US-Chirp3-HD-Aoede',
        languageCode: 'en-US',
      },
      gemini: {
        apiKey: 'env-gemini-key',
        model: 'gemini-3.1-flash-tts-preview',
        voice: 'Kore',
        instructions: 'Speak clearly.',
      },
    },
    s3: { deliveryMode: 'proxy' },
    turnstile: { secret: '' },
  };
  return { calls, pool, storage, config };
}

// 有 DB 列的 fixtures：tts_settings 查詢回傳 row，UPDATE 會把欄位寫回 row，
// 讓 PATCH 之後的 GET/預覽能反映「已儲存」的狀態。
function dbFixtures() {
  const fixture = fixtures();
  let row = null;
  const pool = fixture.pool;
  fixture.pool = {
    ...pool,
    async query(sql, values) {
      fixture.calls.push({ sql, values });
      if (sql.startsWith('SELECT') && sql.includes('FROM tts_settings')) {
        return { rows: row ? [row] : [], rowCount: 1 };
      }
      if (sql.startsWith('UPDATE tts_settings')) {
        row = row ?? {};
        const setPart = sql.slice(sql.indexOf('SET') + 3, sql.indexOf('WHERE'));
        for (const assignment of setPart.split(',').map((part) => part.trim())) {
          const match = assignment.match(/^(\w+)\s*=\s*\$(\d+)$/);
          if (match) row[match[1]] = values[Number(match[2]) - 1];
        }
        row.updated_at = '2026-08-05T00:00:00Z';
        return { rows: [row], rowCount: 1 };
      }
      return pool.query(sql, values);
    },
  };
  return fixture;
}

const adminHeaders = () => ({ 'x-admin-key': 'a'.repeat(32) });

test('GET /v1/admin/tts-settings requires admin auth and returns effective settings', async () => {
  const fixture = fixtures();
  const app = await buildApp({ ...fixture, ttsProvider: new FakeTtsProvider() });

  const unauthorized = await app.inject({
    method: 'GET',
    url: '/v1/admin/tts-settings',
  });
  assert.equal(unauthorized.statusCode, 401);

  const response = await app.inject({
    method: 'GET',
    url: '/v1/admin/tts-settings',
    headers: adminHeaders(),
  });
  assert.equal(response.statusCode, 200);
  const data = response.json();
  // 沒有 DB 列時回傳環境變數的生效值
  assert.equal(data.provider, 'fake');
  assert.equal(data.providerInDb, null);
  assert.equal(data.openai.model, 'gpt-4o-mini-tts');
  assert.equal(data.openai.apiKeyStored, false);
  assert.equal(data.elevenlabs.apiKeyStored, false);
  assert.equal(data.kokoro.baseUrl, 'http://localhost:8880/v1');
  assert.equal(data.kokoro.responseFormat, 'mp3');
  assert.equal(data.kokoro.downloadFormat, '');
  assert.equal(data.kokoro.stream, true);
  assert.equal(data.kokoro.returnDownloadLink, false);
  assert.equal(data.kokoro.volumeMultiplier, 1);
  await app.close();
});

test('PATCH /v1/admin/tts-settings validates the body and rejects incomplete providers', async () => {
  const fixture = fixtures();
  const app = await buildApp({ ...fixture, ttsProvider: new FakeTtsProvider() });

  const badProvider = await app.inject({
    method: 'PATCH',
    url: '/v1/admin/tts-settings',
    headers: adminHeaders(),
    payload: { provider: 'wat' },
  });
  assert.equal(badProvider.statusCode, 400);
  assert.equal(badProvider.json().error, 'invalid_tts_settings');

  // fake 沒有必填欄位，可以儲存
  const fakeSave = await app.inject({
    method: 'PATCH',
    url: '/v1/admin/tts-settings',
    headers: adminHeaders(),
    payload: { provider: 'fake' },
  });
  assert.equal(fakeSave.statusCode, 200);
  assert.equal(fakeSave.json().provider, 'fake');

  const invalidBaseUrl = await app.inject({
    method: 'PATCH',
    url: '/v1/admin/tts-settings',
    headers: adminHeaders(),
    payload: { provider: 'kokoro', kokoro: { baseUrl: 'not-a-url' } },
  });
  assert.equal(invalidBaseUrl.statusCode, 400);
  assert.equal(invalidBaseUrl.json().error, 'invalid_tts_settings');
  await app.close();

  // 環境變數缺少 ElevenLabs Voice ID 時，切到 elevenlabs 會被擋下
  const noVoice = fixtures();
  noVoice.config.tts.elevenlabs.voice = '';
  const app2 = await buildApp({ ...noVoice, ttsProvider: new FakeTtsProvider() });
  const incomplete = await app2.inject({
    method: 'PATCH',
    url: '/v1/admin/tts-settings',
    headers: adminHeaders(),
    payload: { provider: 'elevenlabs', elevenlabs: { model: 'eleven_turbo_v2_5' } },
  });
  assert.equal(incomplete.statusCode, 400);
  assert.equal(incomplete.json().error, 'incomplete_tts_settings');
  assert.match(incomplete.json().message, /Voice ID/);
  await app2.close();
});

test('PATCH /v1/admin/tts-settings checks the new providers for missing keys and voices', async () => {
  // google 缺 voice（環境變數與網頁設定皆為空）→ 擋下
  const noGoogleVoice = fixtures();
  noGoogleVoice.config.tts.google.voice = '';
  const app1 = await buildApp({
    ...noGoogleVoice,
    ttsProvider: new FakeTtsProvider(),
  });
  const googleNoVoice = await app1.inject({
    method: 'PATCH',
    url: '/v1/admin/tts-settings',
    headers: adminHeaders(),
    payload: { provider: 'google', google: { apiKey: 'web-key' } },
  });
  assert.equal(googleNoVoice.statusCode, 400);
  assert.equal(googleNoVoice.json().error, 'incomplete_tts_settings');
  assert.match(googleNoVoice.json().message, /Voice/);
  await app1.close();

  // gemini 缺 API key → 擋下；補上 key 即可儲存
  const noGeminiKey = fixtures();
  noGeminiKey.config.tts.gemini.apiKey = '';
  const app2 = await buildApp({
    ...noGeminiKey,
    ttsProvider: new FakeTtsProvider(),
  });
  const geminiNoKey = await app2.inject({
    method: 'PATCH',
    url: '/v1/admin/tts-settings',
    headers: adminHeaders(),
    payload: { provider: 'gemini', gemini: { model: 'gemini-3.1-flash-tts-preview' } },
  });
  assert.equal(geminiNoKey.statusCode, 400);
  assert.equal(geminiNoKey.json().error, 'incomplete_tts_settings');
  assert.match(geminiNoKey.json().message, /API Key/);
  await app2.close();

  // 儲存 gemini / openai-compatible / google 成功後，GET 反映已儲存設定
  const fixture = dbFixtures();
  const app3 = await buildApp({
    ...fixture,
    ttsManager: new TtsManager({
      envTts: fixture.config.tts,
      pool: fixture.pool,
    }),
  });
  const geminiOk = await app3.inject({
    method: 'PATCH',
    url: '/v1/admin/tts-settings',
    headers: adminHeaders(),
    payload: { provider: 'gemini', gemini: { apiKey: 'web-gemini-key' } },
  });
  assert.equal(geminiOk.statusCode, 200);
  assert.equal(geminiOk.json().provider, 'gemini');
  assert.equal(geminiOk.json().gemini.apiKeyStored, true);
  assert.equal(geminiOk.json().gemini.apiKeyHint, maskApiKey('web-gemini-key'));

  const compatOk = await app3.inject({
    method: 'PATCH',
    url: '/v1/admin/tts-settings',
    headers: adminHeaders(),
    payload: {
      provider: 'openai-compatible',
      'openai-compatible': {
        baseUrl: 'https://compat.example.com/v1',
        apiKey: 'compat-key',
      },
    },
  });
  assert.equal(compatOk.statusCode, 200);
  assert.equal(compatOk.json().provider, 'openai-compatible');
  assert.equal(
    compatOk.json()['openai-compatible'].baseUrl,
    'https://compat.example.com/v1',
  );

  const googleOk = await app3.inject({
    method: 'PATCH',
    url: '/v1/admin/tts-settings',
    headers: adminHeaders(),
    payload: {
      provider: 'google',
      google: { apiKey: 'web-google-key', voice: 'en-US-Chirp3-HD-Kore' },
    },
  });
  assert.equal(googleOk.statusCode, 200);
  assert.equal(googleOk.json().provider, 'google');
  assert.equal(googleOk.json().google.voice, 'en-US-Chirp3-HD-Kore');
  assert.equal(googleOk.json().google.languageCode, 'en-US');
  await app3.close();
});

test('PATCH /v1/admin/tts-settings persists an update and reports it as stored', async () => {
  const fixture = dbFixtures();
  const app = await buildApp({
    ...fixture,
    ttsManager: new TtsManager({
      envTts: fixture.config.tts,
      pool: fixture.pool,
    }),
  });

  const response = await app.inject({
    method: 'PATCH',
    url: '/v1/admin/tts-settings',
    headers: adminHeaders(),
    payload: {
      provider: 'elevenlabs',
      elevenlabs: { model: 'eleven_turbo_v2_5', voice: 'db_voice_id' },
    },
  });
  assert.equal(response.statusCode, 200);
  const data = response.json();
  assert.equal(data.provider, 'elevenlabs');
  assert.equal(data.providerInDb, 'elevenlabs');
  assert.equal(data.elevenlabs.model, 'eleven_turbo_v2_5');
  assert.equal(data.elevenlabs.modelInDb, true);
  assert.equal(data.elevenlabs.voice, 'db_voice_id');
  assert.equal(data.elevenlabs.voiceInDb, true);
  assert.equal(data.updatedAt, '2026-08-05T00:00:00Z');

  const update = fixture.calls.find(
    (call) => call.sql && call.sql.startsWith('UPDATE tts_settings'),
  );
  assert.ok(update, 'expected an UPDATE against tts_settings');
  assert.match(update.sql, /provider = \$1/);
  assert.match(update.sql, /elevenlabs_model = \$2/);
  assert.match(update.sql, /elevenlabs_voice = \$3/);
  assert.equal(update.values[0], 'elevenlabs');
  assert.equal(update.values[1], 'eleven_turbo_v2_5');
  assert.equal(update.values[2], 'db_voice_id');
  // 未提供的欄位不會被寫入
  assert.doesNotMatch(update.sql, /openai_api_key/);

  // 儲存後 GET 也回傳同一份已儲存設定
  const view = await app.inject({
    method: 'GET',
    url: '/v1/admin/tts-settings',
    headers: adminHeaders(),
  });
  assert.equal(view.statusCode, 200);
  assert.equal(view.json().provider, 'elevenlabs');
  assert.equal(view.json().elevenlabs.modelInDb, true);
  await app.close();
});

test('PATCH /v1/admin/tts-settings persists Kokoro-FastAPI Web/API options', async () => {
  const fixture = dbFixtures();
  const app = await buildApp({
    ...fixture,
    ttsManager: new TtsManager({
      envTts: fixture.config.tts,
      pool: fixture.pool,
    }),
  });

  const response = await app.inject({
    method: 'PATCH',
    url: '/v1/admin/tts-settings',
    headers: adminHeaders(),
    payload: {
      provider: 'kokoro',
      kokoro: {
        voice: 'af_bella',
        responseFormat: 'wav',
        downloadFormat: 'flac',
        speed: 1.25,
        stream: false,
        returnDownloadLink: true,
        langCode: 'a',
        volumeMultiplier: 1.2,
        normalizationOptions: { normalize: false },
      },
    },
  });
  assert.equal(response.statusCode, 200);
  const data = response.json();
  assert.equal(data.provider, 'kokoro');
  assert.equal(data.kokoro.voice, 'af_bella');
  assert.equal(data.kokoro.responseFormat, 'wav');
  assert.equal(data.kokoro.downloadFormat, 'flac');
  assert.equal(data.kokoro.speed, 1.25);
  assert.equal(data.kokoro.stream, false);
  assert.equal(data.kokoro.returnDownloadLink, true);
  assert.equal(data.kokoro.langCode, 'a');
  assert.equal(data.kokoro.volumeMultiplier, 1.2);
  assert.equal(data.kokoro.normalizationOptions.normalize, false);

  const update = fixture.calls.find(
    (call) => call.sql && call.sql.startsWith('UPDATE tts_settings'),
  );
  assert.ok(update, 'expected an UPDATE against tts_settings');
  assert.match(update.sql, /kokoro_response_format = \$\d+/);
  assert.match(update.sql, /kokoro_normalization_options = \$\d+/);
  assert.ok(update.values.includes('wav'));
  assert.ok(update.values.includes('false'));
  await app.close();
});

test('PATCH /v1/admin/tts-settings masks stored API keys and omits them from responses', async () => {
  const fixture = dbFixtures();
  const app = await buildApp({
    ...fixture,
    ttsManager: new TtsManager({
      envTts: fixture.config.tts,
      pool: fixture.pool,
    }),
  });

  const response = await app.inject({
    method: 'PATCH',
    url: '/v1/admin/tts-settings',
    headers: adminHeaders(),
    payload: {
      provider: 'openai',
      openai: { apiKey: 'sk-web-secret-1234' },
    },
  });
  assert.equal(response.statusCode, 200);
  const data = response.json();
  assert.equal(data.openai.apiKeyStored, true);
  assert.equal(data.openai.apiKeyHint, maskApiKey('sk-web-secret-1234'));
  // 完整金鑰絕不出現在任何回應
  assert.equal(JSON.stringify(data).includes('sk-web-secret-1234'), false);
  await app.close();
});
