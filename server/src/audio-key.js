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
}) {
  const normalizedText = normalizeSpeechText(text);
  const identity = JSON.stringify({
    text: normalizedText,
    provider,
    model,
    voice,
    instructions: instructions.trim(),
    format,
  });
  return {
    id: sha256Hex(identity),
    normalizedText,
    textHash: sha256Hex(normalizedText),
  };
}
