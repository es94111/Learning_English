import { sha256Hex, createAudioCacheKey } from './audio-key.js';
import {
  audioMimeTypeForFormat,
  normalizeKokoroOptions,
} from './kokoro-options.js';

// 與 App 端 lib/services/tts_service.dart 的 isSingleWord 判斷方式一致：沒有
// 空白字元就視為單字，用來決定 Kokoro 合成要套用 wordSpeed 還是 exampleSpeed。
function isSingleWordText(text) {
  return !/\s/.test(String(text ?? '').trim());
}
import {
  findAudioById,
  markAudioFailed,
  markAudioReady,
  reserveAudio,
} from './db.js';

export class AudioService {
  constructor({ config, pool, storage, provider, ttsManager }) {
    this.pool = pool;
    this.storage = storage;
    // 有 ttsManager（DB 設定可動態切換）就走它；測試與舊呼叫端直接傳
    // provider 時，包成固定解析的靜態 manager 保持相容。
    this.ttsManager =
      ttsManager ?? {
        resolve: async () => ({ tts: config.tts, provider }),
      };
  }

  // 查詢端(/v1/audio/resolve 等)不比對 voice,所以這裡的 voice 純粹是寫入
  // audio_assets.voice 的標籤,用於顯示/除錯與查詢 slot;固定走
  // config.tts.defaultVoice,不隨 TTS_PROVIDER 切換而變。實際打給 provider
  // 的 voice id 是另一個獨立的 providerVoice;它也會納入快取身分，避免
  // provider voice 改變後仍重用舊音檔。
  async defaults() {
    const { tts, provider } = await this.ttsManager.resolve();
    return this.#defaultsFor(tts, provider);
  }

  #defaultsFor(tts, provider) {
    switch (provider.name) {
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
          // 沒有分別設定單字/例句語速時，沿用共用的 speed。
          wordSpeed: tts.kokoro.wordSpeed ?? tts.kokoro.speed,
          exampleSpeed: tts.kokoro.exampleSpeed ?? tts.kokoro.speed,
          kokoroOptions: normalizeKokoroOptions(tts.kokoro),
        };
      case 'openai-compatible':
        return {
          model: tts.openaiCompat.model,
          voice: tts.defaultVoice,
          providerVoice: tts.openaiCompat.voice,
          instructions: '',
          speed: undefined,
        };
      case 'google':
        return {
          model: tts.google.model,
          voice: tts.defaultVoice,
          providerVoice: tts.google.voice,
          instructions: '',
          speed: undefined,
        };
      case 'gemini':
        return {
          model: tts.gemini.model,
          voice: tts.defaultVoice,
          providerVoice: tts.gemini.voice,
          instructions: tts.gemini.instructions,
          speed: undefined,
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
    // 每次合成前重新解析：管理後台改過 TTS 設定後，後續請求自動用新設定。
    const { tts, provider } = await this.ttsManager.resolve();
    const defaults = this.#defaultsFor(tts, provider);
    const model = input.model || defaults.model;
    const voice = input.voice || defaults.voice;
    // 顯式傳入 voice(目前只有管理後台手動指定音色時會傳)代表呼叫端指定
    // 的就是實際 provider voice id，兩者一併覆寫；否則各自走 slot 與
    // provider 專屬 voice。
    const providerVoice = input.voice || defaults.providerVoice || voice;
    const instructions = input.instructions || defaults.instructions;
    const defaultSpeed =
      provider.name === 'kokoro'
        ? (isSingleWordText(input.text) ? defaults.wordSpeed : defaults.exampleSpeed)
        : defaults.speed;
    const speed = input.speed ?? defaultSpeed;
    const format = provider.outputFormat;
    const kokoroOptions =
      provider.name === 'kokoro'
        ? normalizeKokoroOptions(defaults.kokoroOptions)
        : null;
    const key = createAudioCacheKey({
      text: input.text,
      provider: provider.name,
      model,
      voice,
      providerVoice,
      instructions,
      format,
      speed,
      stream: kokoroOptions?.stream,
      langCode: kokoroOptions?.langCode,
      volumeMultiplier: kokoroOptions?.volumeMultiplier,
      normalizationOptions: kokoroOptions?.normalizationOptions,
    });
    const objectKey =
      `audio/${provider.name}/${key.id.slice(0, 2)}/` +
      `${key.id}.${format}`;
    const reservation = await reserveAudio(this.pool, {
      id: key.id,
      textHash: key.textHash,
      text: key.normalizedText,
      provider: provider.name,
      model,
      voice,
      instructions,
      speed: speed ?? null,
      objectKey,
      mimeType: audioMimeTypeForFormat(format),
    });

    if (!reservation.claimed) {
      return {
        asset: reservation.row,
        generated: false,
        pending: reservation.row?.status === 'generating',
      };
    }

    try {
      const audio = await provider.synthesize({
        text: key.normalizedText,
        model,
        voice: providerVoice,
        instructions,
        speed,
        ...(kokoroOptions ? { kokoroOptions } : {}),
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
