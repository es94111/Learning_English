import { createHash } from 'node:crypto';

import {
  isDefaultKokoroNormalizationOptions,
  normalizeKokoroNormalizationOptions,
} from './kokoro-options.js';

export function normalizeSpeechText(text) {
  return text.normalize('NFKC').trim().replace(/\s+/g, ' ');
}

export function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function createAudioCacheKey({
  text,
  provider,
  model,
  voice,
  providerVoice = voice,
  instructions,
  format = 'mp3',
  speed,
  stream,
  langCode,
  volumeMultiplier,
  normalizationOptions,
}) {
  const normalizedText = normalizeSpeechText(text);
  const identityFields = {
    text: normalizedText,
    provider,
    model,
    voice,
    instructions: instructions.trim(),
    format,
  };
  // `voice` is the stable lookup slot used by /v1/audio/resolve, while
  // `providerVoice` is the actual voice id sent to the TTS provider.  Keep
  // the old id when both are equal, but invalidate the generated audio when
  // a provider voice is changed behind a pinned lookup slot.
  if (providerVoice !== voice) {
    identityFields.providerVoice = providerVoice;
  }
  // speed 只在偏離預設值(1)時才加入身分識別,讓既有 provider(從不傳 speed)
  // 的快取 id 維持不變,避免這次改動讓所有已產生的語音全部快取失效。
  if (speed != null && speed !== 1) {
    identityFields.speed = speed;
  }
  // Kokoro 的下列選項會改變實際音訊內容；只有偏離 Web/API 預設值時才加入，
  // 讓既有未使用這些欄位的快取仍可沿用。
  if (stream === false) identityFields.stream = false;
  if (langCode) identityFields.langCode = langCode;
  if (volumeMultiplier != null && volumeMultiplier !== 1) {
    identityFields.volumeMultiplier = volumeMultiplier;
  }
  if (
    normalizationOptions != null &&
    !isDefaultKokoroNormalizationOptions(normalizationOptions)
  ) {
    identityFields.normalizationOptions = normalizeKokoroNormalizationOptions(
      normalizationOptions,
    );
  }
  const identity = JSON.stringify(identityFields);
  return {
    id: sha256Hex(identity),
    normalizedText,
    textHash: sha256Hex(normalizedText),
  };
}
