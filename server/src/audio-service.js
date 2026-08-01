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

  // 產生與查詢(/v1/audio/resolve)必須使用同一個 voice(slot),否則會出現
  // 「已產生但 web 顯示尚未產生」的現象。查詢端固定用 config.tts.defaultVoice
  // (見 app.js),所以這裡的快取身分(voice)也統一走 defaultVoice,不隨
  // TTS_PROVIDER 切換而變——實際打給 provider 的 voice id 是另一個獨立的
  // providerVoice,只在呼叫 provider.synthesize() 時使用，兩者刻意分開，
  // 讓切換 provider 時舊語音仍能被 resolve 端點配對到(見 defaultVoice 註解)。
  defaults() {
    const tts = this.config.tts;
    switch (this.provider.name) {
      case 'elevenlabs':
        return {
          model: tts.elevenlabs.model,
          voice: tts.defaultVoice,
          providerVoice: tts.elevenlabs.voice,
          instructions: '',
          speed: undefined,
        };
      case 'kokoro':
        return {
          model: tts.kokoro.model,
          voice: tts.defaultVoice,
          providerVoice: tts.kokoro.voice,
          instructions: '',
          speed: tts.kokoro.speed,
        };
      case 'fake':
        return {
          model: '',
          voice: '',
          providerVoice: '',
          instructions: '',
          speed: undefined,
        };
      case 'openai':
      default:
        return {
          model: tts.openai.model,
          voice: tts.defaultVoice,
          providerVoice: tts.openai.voice,
          instructions: tts.openai.instructions,
          speed: undefined,
        };
    }
  }

  async synthesize(input) {
    const defaults = this.defaults();
    const model = input.model || defaults.model;
    const voice = input.voice || defaults.voice;
    // 顯式傳入 voice(目前只有管理後台手動指定音色時會傳)代表呼叫端指定
    // 的就是實際 provider voice id，兩者一併覆寫；否則各自走 slot 與
    // provider 專屬 voice。
    const providerVoice = input.voice || defaults.providerVoice || voice;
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
        voice: providerVoice,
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
          voice: providerVoice,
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
