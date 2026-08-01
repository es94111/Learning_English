import { createHash } from 'node:crypto';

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
  instructions,
  format = 'mp3',
  speed,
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
  // speed 只在偏離預設值(1)時才加入身分識別,讓既有 provider(從不傳 speed)
  // 的快取 id 維持不變,避免這次改動讓所有已產生的語音全部快取失效。
  if (speed != null && speed !== 1) {
    identityFields.speed = speed;
  }
  const identity = JSON.stringify(identityFields);
  return {
    id: sha256Hex(identity),
    normalizedText,
    textHash: sha256Hex(normalizedText),
  };
}
