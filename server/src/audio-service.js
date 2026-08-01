import { sha256Hex, createAudioCacheKey } from './audio-key.js';
import {
  findAudioById,
  markAudioFailed,
  markAudioReady,
  reserveAudio,
} from './db.js';

export class AudioService {
  constructor({ config, pool, storage, provider }) {
    this.config = config;
    this.pool = pool;
    this.storage = storage;
    this.provider = provider;
  }

  // 產生與查詢(/v1/audio/resolve)必須使用同一個 voice,否則會出現「已產生
  // 但 web 顯示尚未產生」的現象。查詢端固定用 config.tts.defaultVoice
  // (見 app.js),所以這裡的產生預設也統一走 defaultVoice,不各自讀
  // elevenlabs.voice / openai.voice,避免 TTS_VOICE 與 *_TTS_VOICE 不一致時分裂。
  defaults() {
    const tts = this.config.tts;
    switch (this.provider.name) {
      case 'elevenlabs':
        return {
          model: tts.elevenlabs.model,
          voice: tts.defaultVoice,
          instructions: '',
          speed: undefined,
        };
      case 'kokoro':
        return {
          model: tts.kokoro.model,
          voice: tts.defaultVoice,
          instructions: '',
          speed: tts.kokoro.speed,
        };
      case 'fake':
        return { model: '', voice: '', instructions: '', speed: undefined };
      case 'openai':
      default:
        return {
          model: tts.openai.model,
          voice: tts.defaultVoice,
          instructions: tts.openai.instructions,
          speed: undefined,
        };
    }
  }

  async synthesize(input) {
    const defaults = this.defaults();
    const model = input.model || defaults.model;
    const voice = input.voice || defaults.voice;
    const instructions = input.instructions || defaults.instructions;
    const speed = input.speed ?? defaults.speed;
    const format = this.provider.outputFormat;
    const key = createAudioCacheKey({
      text: input.text,
      provider: this.provider.name,
      model,
      voice,
      instructions,
      format,
      speed,
    });
    const objectKey =
      `audio/${this.provider.name}/${key.id.slice(0, 2)}/` +
      `${key.id}.${format}`;
    const reservation = await reserveAudio(this.pool, {
      id: key.id,
      textHash: key.textHash,
      text: key.normalizedText,
      provider: this.provider.name,
      model,
      voice,
      instructions,
      speed: speed ?? null,
      objectKey,
      mimeType: format === 'wav' ? 'audio/wav' : 'audio/mpeg',
    });

    if (!reservation.claimed) {
      return {
        asset: reservation.row,
        generated: false,
        pending: reservation.row?.status === 'generating',
      };
    }

    try {
      const audio = await this.provider.synthesize({
        text: key.normalizedText,
        model,
        voice,
        instructions,
        speed,
      });
      const digest = sha256Hex(audio.body);
      await this.storage.put(
        objectKey,
        audio.body,
        audio.contentType,
        {
          sha256: digest,
          model,
          voice,
          'ai-generated': 'true',
        },
      );
      await markAudioReady(this.pool, key.id, {
        byteSize: audio.body.byteLength,
        sha256: digest,
      });
      return {
        asset: await findAudioById(this.pool, key.id),
        generated: true,
        pending: false,
      };
    } catch (error) {
      await markAudioFailed(this.pool, key.id, error);
      throw error;
    }
  }
}
