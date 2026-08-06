import assert from 'node:assert/strict';
import test from 'node:test';

import { AudioService } from '../src/audio-service.js';
import { createAudioCacheKey } from '../src/audio-key.js';

class SpyProvider {
  constructor(name = 'kokoro') {
    this.name = name;
    this.outputFormat = 'mp3';
    this.calls = [];
  }

  async synthesize(args) {
    this.calls.push(args);
    return {
      body: Buffer.from('audio'),
      contentType: 'audio/mpeg',
      extension: 'mp3',
    };
  }
}

function fixtures() {
  let insertedValues;
  const pool = {
    async query(sql, values) {
      if (sql.includes('INSERT INTO audio_assets')) {
        insertedValues = values;
        return { rows: [{ id: values[0], status: 'generating' }] };
      }
      if (sql.includes('UPDATE audio_assets')) {
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('FROM audio_assets') && sql.includes('WHERE id = $1')) {
        return {
          rows: [{
            id: insertedValues[0],
            text_value: insertedValues[2],
            provider: insertedValues[3],
            model: insertedValues[4],
            voice: insertedValues[5],
            speed: insertedValues[7],
            object_key: insertedValues[8],
            mime_type: insertedValues[9],
            byte_size: 5,
            sha256: 'abc',
            status: 'ready',
            created_at: new Date().toISOString(),
          }],
        };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  const storage = { async put() {} };
  return { pool, storage, insertedValues: () => insertedValues };
}

test('synthesize keeps the cached voice slot stable while calling the provider with its own voice id', async () => {
  const { pool, storage, insertedValues } = fixtures();
  const provider = new SpyProvider('kokoro');
  const config = {
    tts: {
      // defaultVoice(slot)刻意跟 kokoro.voice(實際傳給 provider 的 id)不同，
      // 模擬「切換 TTS_PROVIDER 後用 TTS_VOICE_SLOT 釘住舊查詢鍵」的情境。
      defaultVoice: 'marin',
      kokoro: { model: 'kokoro', voice: 'af_bella', speed: 1 },
    },
  };
  const service = new AudioService({ config, pool, storage, provider });

  await service.synthesize({ text: 'Daily practice helps.' });

  const expectedKey = createAudioCacheKey({
    text: 'Daily practice helps.',
    provider: 'kokoro',
    model: 'kokoro',
    voice: 'marin',
    providerVoice: 'af_bella',
    instructions: '',
    format: 'mp3',
    speed: 1,
  });
  assert.equal(insertedValues()[0], expectedKey.id);
  assert.equal(insertedValues()[5], 'marin');
  assert.equal(provider.calls.length, 1);
  assert.equal(provider.calls[0].voice, 'af_bella');
});

test('an explicit voice override in the request applies to both the cache slot and the provider call', async () => {
  const { pool, storage, insertedValues } = fixtures();
  const provider = new SpyProvider('kokoro');
  const config = {
    tts: {
      defaultVoice: 'marin',
      kokoro: { model: 'kokoro', voice: 'af_bella', speed: 1 },
    },
  };
  const service = new AudioService({ config, pool, storage, provider });

  await service.synthesize({ text: 'Daily practice helps.', voice: 'af_sky' });

  assert.equal(insertedValues()[5], 'af_sky');
  assert.equal(provider.calls[0].voice, 'af_sky');
});

test('synthesize forwards Kokoro generation options and isolates their cache key', async () => {
  const { pool, storage, insertedValues } = fixtures();
  const provider = new SpyProvider('kokoro');
  const config = {
    tts: {
      defaultVoice: 'marin',
      kokoro: {
        model: 'kokoro',
        voice: 'af_bella',
        responseFormat: 'mp3',
        speed: 1,
        stream: false,
        returnDownloadLink: true,
        downloadFormat: 'wav',
        langCode: 'a',
        volumeMultiplier: 1.2,
        normalizationOptions: { normalize: false },
      },
    },
  };
  const service = new AudioService({ config, pool, storage, provider });

  await service.synthesize({ text: 'sustain' });

  const expectedKey = createAudioCacheKey({
    text: 'sustain',
    provider: 'kokoro',
    model: 'kokoro',
    voice: 'marin',
    providerVoice: 'af_bella',
    instructions: '',
    format: 'mp3',
    speed: 1,
    stream: false,
    langCode: 'a',
    volumeMultiplier: 1.2,
    normalizationOptions: { normalize: false },
  });
  assert.equal(insertedValues()[0], expectedKey.id);
  assert.equal(provider.calls[0].kokoroOptions.stream, false);
  assert.equal(provider.calls[0].kokoroOptions.downloadFormat, 'wav');
  assert.equal(provider.calls[0].kokoroOptions.langCode, 'a');
  assert.equal(provider.calls[0].kokoroOptions.volumeMultiplier, 1.2);
  assert.equal(provider.calls[0].kokoroOptions.normalizationOptions.normalize, false);
});

test('synthesize applies wordSpeed to single words and exampleSpeed to sentences', async () => {
  const { pool, storage } = fixtures();
  const provider = new SpyProvider('kokoro');
  const config = {
    tts: {
      defaultVoice: 'marin',
      kokoro: {
        model: 'kokoro',
        voice: 'af_bella',
        speed: 1,
        wordSpeed: 0.8,
        exampleSpeed: 1.1,
      },
    },
  };
  const service = new AudioService({ config, pool, storage, provider });

  await service.synthesize({ text: 'sustain' });
  await service.synthesize({ text: 'Daily practice helps.' });

  assert.equal(provider.calls[0].speed, 0.8);
  assert.equal(provider.calls[1].speed, 1.1);
});

test('synthesize falls back to the shared speed when wordSpeed/exampleSpeed are unset', async () => {
  const { pool, storage } = fixtures();
  const provider = new SpyProvider('kokoro');
  const config = {
    tts: {
      defaultVoice: 'marin',
      kokoro: { model: 'kokoro', voice: 'af_bella', speed: 1.3 },
    },
  };
  const service = new AudioService({ config, pool, storage, provider });

  await service.synthesize({ text: 'sustain' });
  await service.synthesize({ text: 'Daily practice helps.' });

  assert.equal(provider.calls[0].speed, 1.3);
  assert.equal(provider.calls[1].speed, 1.3);
});

test('synthesize lets an explicit speed override win over word/example defaults', async () => {
  const { pool, storage } = fixtures();
  const provider = new SpyProvider('kokoro');
  const config = {
    tts: {
      defaultVoice: 'marin',
      kokoro: {
        model: 'kokoro',
        voice: 'af_bella',
        speed: 1,
        wordSpeed: 0.8,
        exampleSpeed: 1.1,
      },
    },
  };
  const service = new AudioService({ config, pool, storage, provider });

  await service.synthesize({ text: 'sustain', speed: 2 });

  assert.equal(provider.calls[0].speed, 2);
});
