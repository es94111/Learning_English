// Kokoro-FastAPI 的 OpenAI 相容 /audio/speech 選項。集中在這裡正規化，讓
// 環境變數、管理後台、快取識別與實際 request body 使用同一套預設值。

export const KOKORO_RESPONSE_FORMATS = Object.freeze([
  'mp3',
  'opus',
  'aac',
  'flac',
  'wav',
  'pcm',
]);

export const KOKORO_DEFAULT_NORMALIZATION_OPTIONS = Object.freeze({
  normalize: true,
  unitNormalization: false,
  urlNormalization: true,
  emailNormalization: true,
  optionalPluralizationNormalization: true,
  phoneNormalization: true,
  replaceRemainingSymbols: true,
});

export const KOKORO_DEFAULT_OPTIONS = Object.freeze({
  responseFormat: 'mp3',
  downloadFormat: '',
  stream: true,
  returnDownloadLink: false,
  langCode: '',
  volumeMultiplier: 1,
  normalizationOptions: KOKORO_DEFAULT_NORMALIZATION_OPTIONS,
});

const NORMALIZATION_FIELDS = Object.freeze([
  ['normalize', 'normalize'],
  ['unitNormalization', 'unit_normalization'],
  ['urlNormalization', 'url_normalization'],
  ['emailNormalization', 'email_normalization'],
  ['optionalPluralizationNormalization', 'optional_pluralization_normalization'],
  ['phoneNormalization', 'phone_normalization'],
  ['replaceRemainingSymbols', 'replace_remaining_symbols'],
]);

const FORMAT_SET = new Set(KOKORO_RESPONSE_FORMATS);

function isPlainObject(value) {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

function booleanOption(value, fallback, label) {
  if (value === undefined) return fallback;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1' || normalized === 'yes') {
      return true;
    }
    if (normalized === 'false' || normalized === '0' || normalized === 'no') {
      return false;
    }
  }
  throw new Error(`${label} 必須是布林值`);
}

export function normalizeKokoroFormat(value, fallback = 'mp3', { allowEmpty = false, label = 'Kokoro 格式' } = {}) {
  const normalized = String(value ?? '').trim().toLowerCase();
  if (!normalized) return allowEmpty ? '' : fallback;
  if (!FORMAT_SET.has(normalized)) {
    throw new Error(
      `${label} 必須是 ${KOKORO_RESPONSE_FORMATS.join('、')} 其中之一`,
    );
  }
  return normalized;
}

export function normalizeKokoroNormalizationOptions(
  value,
  fallback = KOKORO_DEFAULT_NORMALIZATION_OPTIONS,
) {
  let source = value;
  if (typeof source === 'string') {
    const raw = source.trim();
    if (!raw) return { ...fallback };
    try {
      source = JSON.parse(raw);
    } catch (error) {
      throw new Error(`normalization_options JSON 格式不正確：${error.message}`);
    }
  }
  if (source == null) return { ...fallback };
  if (!isPlainObject(source)) {
    throw new Error('normalization_options 必須是 JSON 物件');
  }
  const normalized = {};
  for (const [camelKey, apiKey] of NORMALIZATION_FIELDS) {
    const valueKey = Object.prototype.hasOwnProperty.call(source, camelKey)
      ? camelKey
      : apiKey;
    normalized[camelKey] = booleanOption(
      source[valueKey],
      fallback[camelKey],
      `normalization_options.${camelKey}`,
    );
  }
  return normalized;
}

export function kokoroNormalizationOptionsToApi(value) {
  const normalized = normalizeKokoroNormalizationOptions(value);
  return Object.fromEntries(
    NORMALIZATION_FIELDS.map(([camelKey, apiKey]) => [apiKey, normalized[camelKey]]),
  );
}

export function normalizeKokoroOptions(value = {}) {
  const source = isPlainObject(value) ? value : {};
  const rawVolumeMultiplier = source.volumeMultiplier;
  const volumeMultiplier =
    rawVolumeMultiplier == null || rawVolumeMultiplier === ''
      ? NaN
      : Number(rawVolumeMultiplier);
  return {
    responseFormat: normalizeKokoroFormat(
      source.responseFormat,
      KOKORO_DEFAULT_OPTIONS.responseFormat,
      { label: 'KOKORO_RESPONSE_FORMAT' },
    ),
    downloadFormat: normalizeKokoroFormat(
      source.downloadFormat,
      KOKORO_DEFAULT_OPTIONS.downloadFormat,
      { allowEmpty: true, label: 'KOKORO_DOWNLOAD_FORMAT' },
    ),
    stream: booleanOption(
      source.stream,
      KOKORO_DEFAULT_OPTIONS.stream,
      'KOKORO_STREAM',
    ),
    returnDownloadLink: booleanOption(
      source.returnDownloadLink,
      KOKORO_DEFAULT_OPTIONS.returnDownloadLink,
      'KOKORO_RETURN_DOWNLOAD_LINK',
    ),
    langCode: String(source.langCode ?? KOKORO_DEFAULT_OPTIONS.langCode).trim(),
    volumeMultiplier:
      Number.isFinite(volumeMultiplier) && volumeMultiplier >= 0
        ? volumeMultiplier
        : KOKORO_DEFAULT_OPTIONS.volumeMultiplier,
    normalizationOptions: normalizeKokoroNormalizationOptions(
      source.normalizationOptions,
      KOKORO_DEFAULT_OPTIONS.normalizationOptions,
    ),
  };
}

export function audioMimeTypeForFormat(format) {
  switch (String(format ?? '').toLowerCase()) {
    case 'mp3':
      return 'audio/mpeg';
    case 'opus':
      return 'audio/opus';
    case 'aac':
      return 'audio/aac';
    case 'flac':
      return 'audio/flac';
    case 'wav':
      return 'audio/wav';
    case 'pcm':
      return 'audio/pcm';
    default:
      return 'application/octet-stream';
  }
}

export function isDefaultKokoroNormalizationOptions(value) {
  return JSON.stringify(normalizeKokoroNormalizationOptions(value)) ===
    JSON.stringify(KOKORO_DEFAULT_NORMALIZATION_OPTIONS);
}
