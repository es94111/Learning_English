import { createTtsProvider } from './tts-provider.js';
import {
  normalizeKokoroFormat,
  normalizeKokoroOptions,
  normalizeKokoroNormalizationOptions,
} from './kokoro-options.js';

export const TTS_PROVIDERS = [
  'openai',
  'openai-compatible',
  'elevenlabs',
  'kokoro',
  'google',
  'gemini',
  'fake',
];

const MAX_API_KEY_LENGTH = 256;
const MAX_MODEL_LENGTH = 128;
const MAX_VOICE_LENGTH = 128;
const MAX_BASE_URL_LENGTH = 300;

// provider → { UI 欄位名: DB 欄位名 }。apiKey 欄位留空儲存 = 清除（回退環境變數）。
const PROVIDER_FIELDS = {
  openai: {
    apiKey: 'openai_api_key',
    model: 'openai_model',
    voice: 'openai_voice',
  },
  'openai-compatible': {
    baseUrl: 'openai_compat_base_url',
    apiKey: 'openai_compat_api_key',
    model: 'openai_compat_model',
    voice: 'openai_compat_voice',
  },
  elevenlabs: {
    apiKey: 'elevenlabs_api_key',
    apiKeys: 'elevenlabs_api_keys',
    model: 'elevenlabs_model',
    voice: 'elevenlabs_voice',
  },
  kokoro: {
    baseUrl: 'kokoro_base_url',
    apiKey: 'kokoro_api_key',
    model: 'kokoro_model',
    voice: 'kokoro_voice',
    responseFormat: 'kokoro_response_format',
    downloadFormat: 'kokoro_download_format',
    speed: 'kokoro_speed',
    wordSpeed: 'kokoro_word_speed',
    exampleSpeed: 'kokoro_example_speed',
    stream: 'kokoro_stream',
    returnDownloadLink: 'kokoro_return_download_link',
    langCode: 'kokoro_lang_code',
    volumeMultiplier: 'kokoro_volume_multiplier',
    normalizationOptions: 'kokoro_normalization_options',
  },
  google: {
    apiKey: 'google_api_key',
    model: 'google_model',
    voice: 'google_voice',
    languageCode: 'google_language_code',
  },
  gemini: {
    apiKey: 'gemini_api_key',
    model: 'gemini_model',
    voice: 'gemini_voice',
  },
};

const FIELD_LIMITS = {
  apiKey: MAX_API_KEY_LENGTH,
  // 多組金鑰以逗號分隔；允許較長總量（例如 5 把 × 256）。
  apiKeys: MAX_API_KEY_LENGTH * 5,
  model: MAX_MODEL_LENGTH,
  voice: MAX_VOICE_LENGTH,
  baseUrl: MAX_BASE_URL_LENGTH,
  responseFormat: 16,
  downloadFormat: 16,
  langCode: 32,
  normalizationOptions: 2048,
};

const KOKORO_BOOLEAN_FIELDS = new Set(['stream', 'returnDownloadLink']);
const KOKORO_NUMBER_FIELDS = new Set([
  'speed',
  'wordSpeed',
  'exampleSpeed',
  'volumeMultiplier',
]);
const KOKORO_SPEED_FIELDS = new Set(['speed', 'wordSpeed', 'exampleSpeed']);

function dbNumber(dbValue, fallback) {
  const value = pick(dbValue);
  if (value == null) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function dbBoolean(dbValue, fallback) {
  const value = pick(dbValue);
  if (value == null) return fallback;
  if (['true', '1', 'yes', 'on'].includes(value.toLowerCase())) return true;
  if (['false', '0', 'no', 'off'].includes(value.toLowerCase())) return false;
  return fallback;
}

function dbNormalizationOptions(dbValue, fallback) {
  const value = pick(dbValue);
  return value == null
    ? normalizeKokoroNormalizationOptions(fallback)
    : normalizeKokoroNormalizationOptions(value, fallback);
}

// DB 值有填（非空白）就回傳 trim 後的值，否則 null。
function pick(dbValue) {
  const value = typeof dbValue === 'string' ? dbValue.trim() : '';
  return value || null;
}

// 把逗號分隔的金鑰字串解析成去重的非空 key 陣列；留空（空白）或無效輸入回傳
// null，讓呼叫端回退到環境變數（與其他欄位「留空 = 沿用環境變數」一致）。
export function parseApiKeys(raw) {
  if (raw == null) return null;
  if (typeof raw !== 'string') return null;
  const keys = [];
  const seen = new Set();
  for (const part of raw.split(',')) {
    const key = part.trim();
    if (key && !seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  }
  return keys.length ? keys : null;
}

// 把 DB 的 tts_settings 列與環境變數的 tts 設定合併成 createTtsProvider /
// AudioService 用的完整 tts 設定物件。DB 有值的欄位優先；DB 留空一律沿用
// 環境變數，因此管理員在網頁清除某欄位後，行為等同「改回環境變數」。
export function buildEffectiveTts(envTts, row) {
  const envKokoro = normalizeKokoroOptions(envTts.kokoro);
  const dbProvider = pick(row?.provider);
  const provider =
    dbProvider && TTS_PROVIDERS.includes(dbProvider) ? dbProvider : envTts.provider;
  const kokoroSpeed = dbNumber(row?.kokoro_speed, envTts.kokoro.speed ?? 1);
  return {
    provider,
    maxTextLength: envTts.maxTextLength,
    // defaultVoice 是寫入 audio_assets.voice 的標籤（同時是快取鍵），刻意
    // 保持與環境變數一致、不隨網頁切換 provider 而變，避免查詢端語音「消失」
    // （查詢端只比對 text_hash，但快取鍵變了會重複產生）。
    defaultVoice: envTts.defaultVoice,
    openai: {
      apiKey: pick(row?.openai_api_key) ?? envTts.openai.apiKey,
      baseUrl: envTts.openai.baseUrl,
      model: pick(row?.openai_model) ?? envTts.openai.model,
      voice: pick(row?.openai_voice) ?? envTts.openai.voice,
      instructions: envTts.openai.instructions,
    },
    openaiCompat: {
      baseUrl: pick(row?.openai_compat_base_url) ?? envTts.openaiCompat.baseUrl,
      apiKey: pick(row?.openai_compat_api_key) ?? envTts.openaiCompat.apiKey,
      model: pick(row?.openai_compat_model) ?? envTts.openaiCompat.model,
      voice: pick(row?.openai_compat_voice) ?? envTts.openaiCompat.voice,
    },
    elevenlabs: {
      apiKey: pick(row?.elevenlabs_api_key) ?? envTts.elevenlabs.apiKey,
      // DB 的逗號分隔字串優先；DB 留空沿用環境變數（config 已把環境變數
      // ELEVENLABS_API_KEY / ELEVENLABS_API_KEYS 組合成 apiKeys 陣列）。
      apiKeys:
        parseApiKeys(row?.elevenlabs_api_keys) ?? envTts.elevenlabs.apiKeys,
      baseUrl: envTts.elevenlabs.baseUrl,
      model: pick(row?.elevenlabs_model) ?? envTts.elevenlabs.model,
      voice: pick(row?.elevenlabs_voice) ?? envTts.elevenlabs.voice,
      outputFormat: envTts.elevenlabs.outputFormat,
      voiceSettings: envTts.elevenlabs.voiceSettings,
    },
    kokoro: {
      baseUrl: pick(row?.kokoro_base_url) ?? envTts.kokoro.baseUrl,
      apiKey: pick(row?.kokoro_api_key) ?? envTts.kokoro.apiKey,
      model: pick(row?.kokoro_model) ?? envTts.kokoro.model,
      voice: pick(row?.kokoro_voice) ?? envTts.kokoro.voice,
      responseFormat: normalizeKokoroFormat(
        pick(row?.kokoro_response_format) ?? envKokoro.responseFormat,
        'mp3',
        { label: 'Kokoro responseFormat' },
      ),
      downloadFormat: normalizeKokoroFormat(
        pick(row?.kokoro_download_format) ?? envKokoro.downloadFormat,
        '',
        { allowEmpty: true, label: 'Kokoro downloadFormat' },
      ),
      speed: kokoroSpeed,
      // 留空沿用共用的 speed（DB/環境變數皆已解析完的生效值），讓管理員只需要
      // 在單字/例句語速不同時才個別覆寫。
      wordSpeed: dbNumber(row?.kokoro_word_speed, envTts.kokoro.wordSpeed ?? kokoroSpeed),
      exampleSpeed: dbNumber(
        row?.kokoro_example_speed,
        envTts.kokoro.exampleSpeed ?? kokoroSpeed,
      ),
      stream: dbBoolean(row?.kokoro_stream, envKokoro.stream),
      returnDownloadLink: dbBoolean(
        row?.kokoro_return_download_link,
        envKokoro.returnDownloadLink,
      ),
      langCode: pick(row?.kokoro_lang_code) ?? envKokoro.langCode,
      volumeMultiplier: dbNumber(
        row?.kokoro_volume_multiplier,
        envKokoro.volumeMultiplier,
      ),
      normalizationOptions: dbNormalizationOptions(
        row?.kokoro_normalization_options,
        envKokoro.normalizationOptions,
      ),
      proxyUrl: envTts.kokoro.proxyUrl || '',
    },
    google: {
      apiKey: pick(row?.google_api_key) ?? envTts.google.apiKey,
      model: pick(row?.google_model) ?? envTts.google.model,
      voice: pick(row?.google_voice) ?? envTts.google.voice,
      languageCode: pick(row?.google_language_code) ?? envTts.google.languageCode,
    },
    gemini: {
      apiKey: pick(row?.gemini_api_key) ?? envTts.gemini.apiKey,
      model: pick(row?.gemini_model) ?? envTts.gemini.model,
      voice: pick(row?.gemini_voice) ?? envTts.gemini.voice,
      instructions: envTts.gemini.instructions,
    },
  };
}

// 回傳給管理後台顯示用的遮罩金鑰提示（例如 ••••abcd），不留任何完整金鑰。
// 金鑰過短（≤4 字元）時整段遮罩，避免把金鑰本身當作提示洩漏。
export function maskApiKey(apiKey) {
  const key = apiKey ?? '';
  if (!key) return '';
  return key.length <= 4 ? '••••' : `••••${key.slice(-4)}`;
}

export async function getTtsSettingsRow(pool) {
  const result = await pool.query(
    `SELECT provider, openai_api_key, openai_model, openai_voice,
            openai_compat_base_url, openai_compat_api_key,
            openai_compat_model, openai_compat_voice,
            elevenlabs_api_key, elevenlabs_api_keys, elevenlabs_model, elevenlabs_voice,
            kokoro_base_url, kokoro_api_key, kokoro_model, kokoro_voice,
            kokoro_response_format, kokoro_download_format, kokoro_speed,
            kokoro_word_speed, kokoro_example_speed,
            kokoro_stream, kokoro_return_download_link, kokoro_lang_code,
            kokoro_volume_multiplier, kokoro_normalization_options,
            google_api_key, google_model, google_voice, google_language_code,
            gemini_api_key, gemini_model, gemini_voice,
            updated_at
       FROM tts_settings WHERE singleton = TRUE`,
  );
  return result.rows[0] ?? null;
}

// GET /v1/admin/tts-settings 的回應：只回傳遮罩後的金鑰提示與各欄位
// 「目前生效值 + 是否來自 DB」，避免把完整金鑰送回瀏覽器。
export function publicTtsSettings(envTts, row) {
  const effective = buildEffectiveTts(envTts, row);
  return {
    provider: effective.provider,
    providerInDb: pick(row?.provider) ?? null,
    updatedAt: row?.updated_at ?? null,
    openai: {
      apiKeyStored: Boolean(pick(row?.openai_api_key)),
      apiKeyHint: maskApiKey(pick(row?.openai_api_key) ?? ''),
      model: effective.openai.model,
      modelInDb: Boolean(pick(row?.openai_model)),
      voice: effective.openai.voice,
      voiceInDb: Boolean(pick(row?.openai_voice)),
    },
    'openai-compatible': {
      baseUrl: effective.openaiCompat.baseUrl,
      baseUrlInDb: Boolean(pick(row?.openai_compat_base_url)),
      apiKeyStored: Boolean(pick(row?.openai_compat_api_key)),
      apiKeyHint: maskApiKey(pick(row?.openai_compat_api_key) ?? ''),
      model: effective.openaiCompat.model,
      modelInDb: Boolean(pick(row?.openai_compat_model)),
      voice: effective.openaiCompat.voice,
      voiceInDb: Boolean(pick(row?.openai_compat_voice)),
    },
    elevenlabs: {
      apiKeyStored: Boolean(pick(row?.elevenlabs_api_key)),
      apiKeyHint: maskApiKey(pick(row?.elevenlabs_api_key) ?? ''),
      // 生效的多組 key 總數（含環境變數），供 UI 顯示；不送回任何完整金鑰。
      apiKeyCount: (effective.elevenlabs.apiKeys || []).length,
      model: effective.elevenlabs.model,
      modelInDb: Boolean(pick(row?.elevenlabs_model)),
      voice: effective.elevenlabs.voice,
      voiceInDb: Boolean(pick(row?.elevenlabs_voice)),
    },
    kokoro: {
      baseUrl: effective.kokoro.baseUrl,
      baseUrlInDb: Boolean(pick(row?.kokoro_base_url)),
      apiKeyStored: Boolean(pick(row?.kokoro_api_key)),
      apiKeyHint: maskApiKey(pick(row?.kokoro_api_key) ?? ''),
      model: effective.kokoro.model,
      modelInDb: Boolean(pick(row?.kokoro_model)),
      voice: effective.kokoro.voice,
      voiceInDb: Boolean(pick(row?.kokoro_voice)),
      responseFormat: effective.kokoro.responseFormat,
      responseFormatInDb: Boolean(pick(row?.kokoro_response_format)),
      downloadFormat: effective.kokoro.downloadFormat,
      downloadFormatInDb: Boolean(pick(row?.kokoro_download_format)),
      speed: effective.kokoro.speed,
      speedInDb: Boolean(pick(row?.kokoro_speed)),
      wordSpeed: effective.kokoro.wordSpeed,
      wordSpeedInDb: Boolean(pick(row?.kokoro_word_speed)),
      exampleSpeed: effective.kokoro.exampleSpeed,
      exampleSpeedInDb: Boolean(pick(row?.kokoro_example_speed)),
      stream: effective.kokoro.stream,
      streamInDb: Boolean(pick(row?.kokoro_stream)),
      returnDownloadLink: effective.kokoro.returnDownloadLink,
      returnDownloadLinkInDb: Boolean(pick(row?.kokoro_return_download_link)),
      langCode: effective.kokoro.langCode,
      langCodeInDb: Boolean(pick(row?.kokoro_lang_code)),
      volumeMultiplier: effective.kokoro.volumeMultiplier,
      volumeMultiplierInDb: Boolean(pick(row?.kokoro_volume_multiplier)),
      normalizationOptions: effective.kokoro.normalizationOptions,
      normalizationOptionsInDb: Boolean(pick(row?.kokoro_normalization_options)),
    },
    google: {
      apiKeyStored: Boolean(pick(row?.google_api_key)),
      apiKeyHint: maskApiKey(pick(row?.google_api_key) ?? ''),
      model: effective.google.model,
      modelInDb: Boolean(pick(row?.google_model)),
      voice: effective.google.voice,
      voiceInDb: Boolean(pick(row?.google_voice)),
      languageCode: effective.google.languageCode,
      languageCodeInDb: Boolean(pick(row?.google_language_code)),
    },
    gemini: {
      apiKeyStored: Boolean(pick(row?.gemini_api_key)),
      apiKeyHint: maskApiKey(pick(row?.gemini_api_key) ?? ''),
      model: effective.gemini.model,
      modelInDb: Boolean(pick(row?.gemini_model)),
      voice: effective.gemini.voice,
      voiceInDb: Boolean(pick(row?.gemini_voice)),
    },
  };
}

function normalizeTtsUpdateField(providerName, field, raw) {
  if (providerName !== 'kokoro') {
    if (typeof raw !== 'string') {
      throw new Error(`${providerName}.${field} 必須是字串`);
    }
    return raw.trim();
  }

  if (field === 'normalizationOptions') {
    if (raw === '' || raw == null) return '';
    const normalized = normalizeKokoroNormalizationOptions(raw);
    return JSON.stringify(normalized);
  }
  if (KOKORO_BOOLEAN_FIELDS.has(field)) {
    if (raw === '') return '';
    if (typeof raw !== 'boolean' && typeof raw !== 'string') {
      throw new Error(`${providerName}.${field} 必須是布林值`);
    }
    const normalized = String(raw).trim().toLowerCase();
    if (!['true', 'false', '1', '0', 'yes', 'no', 'on', 'off'].includes(normalized)) {
      throw new Error(`${providerName}.${field} 必須是布林值`);
    }
    return ['true', '1', 'yes', 'on'].includes(normalized) ? 'true' : 'false';
  }
  if (KOKORO_NUMBER_FIELDS.has(field)) {
    if (raw === '') return '';
    const value = Number(raw);
    if (!Number.isFinite(value)) {
      throw new Error(`${providerName}.${field} 必須是數字`);
    }
    if (KOKORO_SPEED_FIELDS.has(field) && (value < 0.25 || value > 4)) {
      throw new Error(`${providerName}.${field} 必須介於 0.25 到 4`);
    }
    if (field === 'volumeMultiplier' && (value < 0 || value > 10)) {
      throw new Error(`${providerName}.volumeMultiplier 必須介於 0 到 10`);
    }
    return String(value);
  }
  if (typeof raw !== 'string') {
    throw new Error(`${providerName}.${field} 必須是字串`);
  }
  const value = raw.trim();
  if (field === 'responseFormat' || field === 'downloadFormat') {
    return normalizeKokoroFormat(value, '', {
      allowEmpty: true,
      label: `${providerName}.${field}`,
    });
  }
  return value;
}

// 驗證 PATCH body，回傳 { provider, columns, values } 供組 UPDATE 語句。
// 未提供的欄位 = 不變更；空字串 = 清除 DB 值（回退環境變數）。
export function validateTtsSettingsUpdate(body) {
  const provider = typeof body?.provider === 'string' ? body.provider.trim() : '';
  if (!TTS_PROVIDERS.includes(provider)) {
    throw new Error('provider 必須是 openai、openai-compatible、elevenlabs、kokoro、google、gemini 或 fake');
  }
  const columns = [];
  const values = [];
  for (const [providerName, mapping] of Object.entries(PROVIDER_FIELDS)) {
    const section = body?.[providerName];
    if (section == null || typeof section !== 'object' || Array.isArray(section)) {
      continue;
    }
    for (const [field, column] of Object.entries(mapping)) {
      const raw = section[field];
      if (raw === undefined) continue;
      const value = normalizeTtsUpdateField(providerName, field, raw);
      const limit = FIELD_LIMITS[field];
      if (limit != null && value.length > limit) {
        throw new Error(`${providerName}.${field} 不能超過 ${limit} 個字元`);
      }
      if (field === 'baseUrl' && value && !/^https?:\/\//i.test(value)) {
        throw new Error(`${providerName}.baseUrl 必須以 http:// 或 https:// 開頭`);
      }
      columns.push(column);
      values.push(value);
    }
  }
  return { provider, columns, values };
}

// 在管理後台儲存設定後，讓合成請求改走新的 provider/金鑰/模型/音色。
// resolve() 結果會快取，reload() 清除快取並重新讀取 DB。
export class TtsManager {
  constructor({ envTts, pool }) {
    this.envTts = envTts;
    this.pool = pool;
    this.cached = null;
    this.pending = null;
  }

  async resolve() {
    if (this.cached) return this.cached;
    if (!this.pending) {
      this.pending = this.#load().finally(() => {
        this.pending = null;
      });
    }
    return this.pending;
  }

  async #load() {
    const row = await getTtsSettingsRow(this.pool);
    const tts = buildEffectiveTts(this.envTts, row);
    this.cached = { tts, provider: createTtsProvider(tts) };
    return this.cached;
  }

  async reload() {
    this.cached = null;
    return this.resolve();
  }

  async publicSettings() {
    return publicTtsSettings(this.envTts, await getTtsSettingsRow(this.pool));
  }
}




