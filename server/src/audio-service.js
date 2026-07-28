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

  async synthesize(input) {
    const model = input.model || this.config.tts.openai.model;
    const voice = input.voice || this.config.tts.openai.voice;
    const instructions =
      input.instructions || this.config.tts.openai.instructions;
    const format = this.provider.outputFormat;
    const key = createAudioCacheKey({
      text: input.text,
      provider: this.provider.name,
      model,
      voice,
      instructions,
      format,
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
