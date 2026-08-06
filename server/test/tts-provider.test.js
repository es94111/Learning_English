import assert from 'node:assert/strict';
import test from 'node:test';
import { ProxyAgent } from 'undici';

import {
  FakeTtsProvider,
  OpenAiTtsProvider,
  OpenAiCompatibleTtsProvider,
  ElevenLabsTtsProvider,
  KokoroTtsProvider,
  GoogleCloudTtsProvider,
  GeminiTtsProvider,
} from '../src/tts-provider.js';

test('OpenAI provider calls the speech endpoint without exposing its key', async () => {
  let captured;
  const provider = new OpenAiTtsProvider(
    {
      apiKey: 'server-only-key',
      baseUrl: 'https://api.openai.test/v1',
    },
    async (url, options) => {
      captured = { url, options };
      return new Response(Buffer.from([1, 2, 3]), {
        status: 200,
        headers: { 'content-type': 'audio/mpeg' },
      });
    },
  );

  const result = await provider.synthesize({
    text: 'Hello.',
    model: 'gpt-4o-mini-tts',
    voice: 'marin',
    instructions: 'Speak clearly.',
  });

  assert.equal(captured.url, 'https://api.openai.test/v1/audio/speech');
  assert.equal(
    captured.options.headers.Authorization,
    'Bearer server-only-key',
  );
  assert.deepEqual(JSON.parse(captured.options.body), {
    model: 'gpt-4o-mini-tts',
    voice: 'marin',
    input: 'Hello.',
    instructions: 'Speak clearly.',
    response_format: 'mp3',
  });
  assert.equal(result.contentType, 'audio/mpeg');
  assert.deepEqual(result.body, Buffer.from([1, 2, 3]));
});

test('ElevenLabs provider posts to the per-voice TTS endpoint with xi-api-key', async () => {
  let captured;
  const provider = new ElevenLabsTtsProvider(
    {
      apiKey: 'eleven-key',
      baseUrl: 'https://api.elevenlabs.io/v1',
      model: 'eleven_multilingual_v2',
      voice: 'JBFqnCBsd6RMkjVDRZzb',
      outputFormat: 'mp3_44100_128',
      voiceSettings: { stability: 0.5, similarity_boost: 0.75 },
    },
    async (url, options) => {
      captured = { url, options };
      return new Response(Buffer.from([9, 8, 7]), {
        status: 200,
        headers: { 'content-type': 'audio/mpeg' },
      });
    },
  );

  const result = await provider.synthesize({
    text: 'Hello.',
    model: 'eleven_multilingual_v2',
    voice: 'JBFqnCBsd6RMkjVDRZzb',
    instructions: '',
  });

  assert.equal(
    captured.url.toString(),
    'https://api.elevenlabs.io/v1/text-to-speech/JBFqnCBsd6RMkjVDRZzb?output_format=mp3_44100_128',
  );
  assert.equal(captured.options.headers['xi-api-key'], 'eleven-key');
  assert.deepEqual(JSON.parse(captured.options.body), {
    text: 'Hello.',
    model_id: 'eleven_multilingual_v2',
    voice_settings: { stability: 0.5, similarity_boost: 0.75 },
  });
  assert.equal(result.contentType, 'audio/mpeg');
  assert.equal(result.extension, 'mp3');
  assert.deepEqual(result.body, Buffer.from([9, 8, 7]));
});

test('ElevenLabs provider surfaces upstream errors without leaking the key', async () => {
  const provider = new ElevenLabsTtsProvider(
    {
      apiKey: 'eleven-key',
      baseUrl: 'https://api.elevenlabs.io/v1',
      model: 'eleven_multilingual_v2',
      voice: 'JBFqnCBsd6RMkjVDRZzb',
      outputFormat: 'mp3_44100_128',
      voiceSettings: null,
    },
    async () =>
      new Response('{"detail":{"status":422}}', { status: 422 }),
  );
  await assert.rejects(
    provider.synthesize({
      text: 'Hello.',
      model: 'eleven_multilingual_v2',
      voice: 'JBFqnCBsd6RMkjVDRZzb',
    }),
    /ElevenLabs TTS failed \(422\)/,
  );
});

test('ElevenLabs provider attaches status and Retry-After to the thrown error', async () => {
  const provider = new ElevenLabsTtsProvider(
    {
      apiKey: 'eleven-key',
      baseUrl: 'https://api.elevenlabs.io/v1',
      model: 'eleven_multilingual_v2',
      voice: 'JBFqnCBsd6RMkjVDRZzb',
      outputFormat: 'mp3_44100_128',
      voiceSettings: null,
    },
    async () =>
      new Response('rate limited', {
        status: 429,
        headers: { 'retry-after': '7' },
      }),
  );
  try {
    await provider.synthesize({
      text: 'Hello.',
      model: 'eleven_multilingual_v2',
      voice: 'JBFqnCBsd6RMkjVDRZzb',
    });
    assert.fail('expected synthesize to reject');
  } catch (error) {
    assert.equal(error.status, 429);
    assert.equal(error.retryAfter, 7);
  }
});

test('ElevenLabs provider rotates to the next API key on a 429 rate limit', async () => {
  const keysUsed = [];
  const provider = new ElevenLabsTtsProvider(
    {
      apiKey: 'key-one',
      apiKeys: ['key-two', 'key-three'],
      baseUrl: 'https://api.elevenlabs.io/v1',
      model: 'eleven_multilingual_v2',
      voice: 'JBFqnCBsd6RMkjVDRZzb',
      outputFormat: 'mp3_44100_128',
      voiceSettings: null,
    },
    async (url, options) => {
      keysUsed.push(options.headers['xi-api-key']);
      if (options.headers['xi-api-key'] === 'key-two') {
        return new Response('rate limited', { status: 429 });
      }
      return new Response(Buffer.from([1, 2, 3]), {
        status: 200,
        headers: { 'content-type': 'audio/mpeg' },
      });
    },
  );

  // 第一次合成：key-one → 成功，游標移到 key-two。
  const first = await provider.synthesize({
    text: 'Hello.',
    model: 'eleven_multilingual_v2',
    voice: 'JBFqnCBsd6RMkjVDRZzb',
  });
  assert.deepEqual(first.body, Buffer.from([1, 2, 3]));

  // 第二次合成：key-two → 429，自動換 key-three → 成功。
  const second = await provider.synthesize({
    text: 'World.',
    model: 'eleven_multilingual_v2',
    voice: 'JBFqnCBsd6RMkjVDRZzb',
  });
  assert.deepEqual(second.body, Buffer.from([1, 2, 3]));

  assert.deepEqual(keysUsed, ['key-one', 'key-two', 'key-three']);
});

test('ElevenLabs provider throws when all keys are rate-limited', async () => {
  const keysUsed = [];
  const provider = new ElevenLabsTtsProvider(
    {
      apiKey: 'key-one',
      apiKeys: ['key-two'],
      baseUrl: 'https://api.elevenlabs.io/v1',
      model: 'eleven_multilingual_v2',
      voice: 'JBFqnCBsd6RMkjVDRZzb',
      outputFormat: 'mp3_44100_128',
      voiceSettings: null,
    },
    async (url, options) => {
      keysUsed.push(options.headers['xi-api-key']);
      return new Response('rate limited', { status: 429 });
    },
  );
  try {
    await provider.synthesize({
      text: 'Hello.',
      model: 'eleven_multilingual_v2',
      voice: 'JBFqnCBsd6RMkjVDRZzb',
    });
    assert.fail('expected synthesize to reject');
  } catch (error) {
    assert.equal(error.status, 429);
  }
  // 兩把 key 各試一次後拋出，沒有無限輪迴。
  assert.deepEqual(keysUsed, ['key-one', 'key-two']);
});

test('ElevenLabs provider requires a voice_id', async () => {
  const provider = new ElevenLabsTtsProvider(
    {
      apiKey: 'eleven-key',
      baseUrl: 'https://api.elevenlabs.io/v1',
      model: 'eleven_multilingual_v2',
      voice: '',
      outputFormat: 'mp3_44100_128',
      voiceSettings: null,
    },
    async () => new Response(Buffer.from([]), { status: 200 }),
  );
  await assert.rejects(
    provider.synthesize({ text: 'Hello.', model: 'eleven_multilingual_v2' }),
    /voice_id/,
  );
});

test('Kokoro provider posts to the OpenAI-compatible speech endpoint with voice and speed', async () => {
  let captured;
  const provider = new KokoroTtsProvider(
    {
      baseUrl: 'http://localhost:8880/v1',
      model: 'kokoro',
      voice: 'af_bella',
      responseFormat: 'mp3',
      speed: 1,
    },
    async (url, options) => {
      captured = { url, options };
      return new Response(Buffer.from([4, 5, 6]), {
        status: 200,
        headers: { 'content-type': 'audio/mpeg' },
      });
    },
  );

  const result = await provider.synthesize({
    text: 'Hello.',
    model: 'kokoro',
    voice: 'af_bella',
    speed: 1.3,
  });

  assert.equal(captured.url, 'http://localhost:8880/v1/audio/speech');
  assert.equal(captured.options.headers.Authorization, undefined);
  assert.deepEqual(JSON.parse(captured.options.body), {
    model: 'kokoro',
    voice: 'af_bella',
    input: 'Hello.',
    response_format: 'mp3',
    speed: 1.3,
    stream: true,
    return_download_link: false,
    volume_multiplier: 1,
    normalization_options: {
      normalize: true,
      unit_normalization: false,
      url_normalization: true,
      email_normalization: true,
      optional_pluralization_normalization: true,
      phone_normalization: true,
      replace_remaining_symbols: true,
    },
  });
  assert.equal(result.contentType, 'audio/mpeg');
  assert.equal(result.extension, 'mp3');
  assert.deepEqual(result.body, Buffer.from([4, 5, 6]));
});

test('Kokoro provider falls back to configured voice/speed and only sends an auth header when a key is set', async () => {
  let captured;
  const provider = new KokoroTtsProvider(
    {
      baseUrl: 'http://localhost:8880/v1',
      apiKey: 'gateway-key',
      model: 'kokoro',
      voice: 'af_bella',
      responseFormat: 'mp3',
      speed: 0.9,
    },
    async (url, options) => {
      captured = { url, options };
      return new Response(Buffer.from([]), {
        status: 200,
        headers: { 'content-type': 'audio/mpeg' },
      });
    },
  );

  await provider.synthesize({ text: 'Hello.' });

  assert.equal(captured.options.headers.Authorization, 'Bearer gateway-key');
  assert.deepEqual(JSON.parse(captured.options.body), {
    model: 'kokoro',
    voice: 'af_bella',
    input: 'Hello.',
    response_format: 'mp3',
    speed: 0.9,
    stream: true,
    return_download_link: false,
    volume_multiplier: 1,
    normalization_options: {
      normalize: true,
      unit_normalization: false,
      url_normalization: true,
      email_normalization: true,
      optional_pluralization_normalization: true,
      phone_normalization: true,
      replace_remaining_symbols: true,
    },
  });
});

test('Kokoro provider forwards Web/API language, delivery, volume, and normalization options', async () => {
  let captured;
  const provider = new KokoroTtsProvider(
    {
      baseUrl: 'http://localhost:8880/v1',
      model: 'kokoro',
      voice: 'af_bella',
      responseFormat: 'mp3',
      downloadFormat: 'wav',
      speed: 1,
      stream: false,
      returnDownloadLink: true,
      langCode: 'a',
      volumeMultiplier: 1.25,
      normalizationOptions: {
        normalize: false,
        unitNormalization: true,
      },
    },
    async (url, options) => {
      captured = { url, options };
      return new Response(Buffer.from([4, 5, 6]), {
        status: 200,
        headers: { 'content-type': 'audio/mpeg' },
      });
    },
  );

  await provider.synthesize({ text: 'sustain' });

  assert.deepEqual(JSON.parse(captured.options.body), {
    model: 'kokoro',
    voice: 'af_bella',
    input: 'sustain',
    response_format: 'mp3',
    download_format: 'wav',
    speed: 1,
    stream: false,
    return_download_link: true,
    lang_code: 'a',
    volume_multiplier: 1.25,
    normalization_options: {
      normalize: false,
      unit_normalization: true,
      url_normalization: true,
      email_normalization: true,
      optional_pluralization_normalization: true,
      phone_normalization: true,
      replace_remaining_symbols: true,
    },
  });
});

test('Kokoro provider routes through a proxy dispatcher when KOKORO_PROXY_URL is configured', async () => {
  let captured;
  const provider = new KokoroTtsProvider(
    {
      baseUrl: 'http://100.64.1.2:8880/v1',
      model: 'kokoro',
      voice: 'af_bella',
      responseFormat: 'mp3',
      speed: 1,
      proxyUrl: 'http://tailscale.zeabur.internal:1055',
    },
    async (url, options) => {
      captured = { url, options };
      return new Response(Buffer.from([]), {
        status: 200,
        headers: { 'content-type': 'audio/mpeg' },
      });
    },
  );

  await provider.synthesize({ text: 'Hello.' });

  assert.ok(captured.options.dispatcher instanceof ProxyAgent);
});

test('Kokoro provider does not set a dispatcher without KOKORO_PROXY_URL', async () => {
  let captured;
  const provider = new KokoroTtsProvider(
    {
      baseUrl: 'http://localhost:8880/v1',
      model: 'kokoro',
      voice: 'af_bella',
      responseFormat: 'mp3',
      speed: 1,
    },
    async (url, options) => {
      captured = { url, options };
      return new Response(Buffer.from([]), {
        status: 200,
        headers: { 'content-type': 'audio/mpeg' },
      });
    },
  );

  await provider.synthesize({ text: 'Hello.' });

  assert.equal(captured.options.dispatcher, undefined);
});

test('Kokoro provider surfaces upstream errors', async () => {
  const provider = new KokoroTtsProvider(
    {
      baseUrl: 'http://localhost:8880/v1',
      model: 'kokoro',
      voice: 'af_bella',
      responseFormat: 'mp3',
      speed: 1,
    },
    async () => new Response('bad request', { status: 400 }),
  );
  await assert.rejects(
    provider.synthesize({ text: 'Hello.' }),
    /Kokoro TTS failed \(400\)/,
  );
});

test('fake provider returns a valid WAV container for local smoke tests', async () => {
  const result = await new FakeTtsProvider().synthesize();
  assert.equal(result.contentType, 'audio/wav');
  assert.equal(result.body.subarray(0, 4).toString(), 'RIFF');
  assert.equal(result.body.subarray(8, 12).toString(), 'WAVE');
});

test('OpenAI-compatible provider posts to a custom baseUrl speech endpoint', async () => {
  let captured;
  const provider = new OpenAiCompatibleTtsProvider(
    {
      apiKey: 'compat-key',
      baseUrl: 'https://compat.example.com/v1',
    },
    async (url, options) => {
      captured = { url, options };
      return new Response(Buffer.from([1, 2, 3]), {
        status: 200,
        headers: { 'content-type': 'audio/mpeg' },
      });
    },
  );

  const result = await provider.synthesize({
    text: 'Hello.',
    model: 'gpt-4o-mini-tts',
    voice: 'nova',
  });

  assert.equal(provider.name, 'openai-compatible');
  assert.equal(provider.outputFormat, 'mp3');
  assert.equal(captured.url, 'https://compat.example.com/v1/audio/speech');
  assert.equal(captured.options.headers.Authorization, 'Bearer compat-key');
  assert.deepEqual(JSON.parse(captured.options.body), {
    model: 'gpt-4o-mini-tts',
    voice: 'nova',
    input: 'Hello.',
    response_format: 'mp3',
  });
  assert.equal(result.contentType, 'audio/mpeg');
  assert.deepEqual(result.body, Buffer.from([1, 2, 3]));
});

test('Google Cloud provider posts to text:synthesize and decodes the base64 audioContent', async () => {
  let captured;
  const provider = new GoogleCloudTtsProvider(
    {
      apiKey: 'google-key',
      baseUrl: 'https://texttospeech.googleapis.com/v1beta1',
      model: '',
      voice: 'en-US-Chirp3-HD-Aoede',
      languageCode: 'en-US',
    },
    async (url, options) => {
      captured = { url, options };
      return new Response(
        JSON.stringify({ audioContent: Buffer.from([9, 8, 7]).toString('base64') }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    },
  );

  const result = await provider.synthesize({
    text: 'Hello.',
    model: '',
    voice: 'en-US-Chirp3-HD-Aoede',
  });

  assert.equal(provider.name, 'google');
  assert.equal(captured.url, 'https://texttospeech.googleapis.com/v1beta1/text:synthesize');
  assert.equal(captured.options.headers['x-goog-api-key'], 'google-key');
  assert.deepEqual(JSON.parse(captured.options.body), {
    input: { text: 'Hello.' },
    voice: { languageCode: 'en-US', name: 'en-US-Chirp3-HD-Aoede' },
    audioConfig: { audioEncoding: 'MP3' },
  });
  assert.equal(result.contentType, 'audio/mpeg');
  assert.equal(result.extension, 'mp3');
  assert.deepEqual(result.body, Buffer.from([9, 8, 7]));
});

test('Google Cloud provider includes voiceConfig.model and defaults the language when set', async () => {
  let captured;
  const provider = new GoogleCloudTtsProvider(
    {
      apiKey: 'google-key',
      baseUrl: 'https://texttospeech.googleapis.com/v1beta1',
      model: 'gemini-tts',
      voice: 'en-US-Gemini-TTS-A',
      languageCode: '',
    },
    async (url, options) => {
      captured = { url, options };
      return new Response(JSON.stringify({ audioContent: 'AAAA' }), { status: 200 });
    },
  );

  await provider.synthesize({ text: 'Hello.', model: '', voice: '' });

  const body = JSON.parse(captured.options.body);
  assert.equal(body.voice.languageCode, 'en-US');
  assert.deepEqual(body.voiceConfig, { model: 'gemini-tts' });
});

test('Google Cloud provider requires a voice and surfaces upstream errors', async () => {
  const provider = new GoogleCloudTtsProvider(
    {
      apiKey: 'google-key',
      baseUrl: 'https://texttospeech.googleapis.com/v1beta1',
      model: '',
      voice: '',
      languageCode: 'en-US',
    },
    async () => new Response('{"error":{"message":"bad"}}', { status: 400 }),
  );
  await assert.rejects(
    provider.synthesize({ text: 'Hello.' }),
    /voice name/,
  );

  const failing = new GoogleCloudTtsProvider(
    {
      apiKey: 'google-key',
      baseUrl: 'https://texttospeech.googleapis.com/v1beta1',
      model: '',
      voice: 'en-US-Chirp3-HD-Aoede',
      languageCode: 'en-US',
    },
    async () => new Response('{"error":{"message":"bad"}}', { status: 400 }),
  );
  await assert.rejects(
    failing.synthesize({ text: 'Hello.' }),
    /Google Cloud TTS failed \(400\)/,
  );
});

test('Gemini provider posts to the interactions endpoint and wraps raw PCM in a WAV header', async () => {
  const pcm = Buffer.from([1, 2, 3, 4, 5, 6]);
  let captured;
  const provider = new GeminiTtsProvider(
    {
      apiKey: 'gemini-key',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-3.1-flash-tts-preview',
      voice: 'Kore',
      instructions: 'Speak clearly.',
    },
    async (url, options) => {
      captured = { url, options };
      return new Response(
        JSON.stringify({
          steps: [
            {
              type: 'model_output',
              content: [
                { type: 'audio', data: pcm.toString('base64') },
              ],
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    },
  );

  const result = await provider.synthesize({
    text: 'Hello.',
    model: 'gemini-3.1-flash-tts-preview',
    voice: 'Kore',
    instructions: 'Speak clearly.',
  });

  assert.equal(provider.name, 'gemini');
  assert.equal(provider.outputFormat, 'wav');
  assert.equal(captured.url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
  assert.equal(captured.options.headers['x-goog-api-key'], 'gemini-key');
  const body = JSON.parse(captured.options.body);
  assert.equal(body.model, 'gemini-3.1-flash-tts-preview');
  assert.match(body.input, /^Speak clearly\.\n\nTTS the following text exactly: Hello\.$/);
  assert.deepEqual(body.response_format, { type: 'audio' });
  assert.deepEqual(body.generation_config.speech_config, [{ voice: 'Kore' }]);
  // raw PCM 會被包上 WAV 檔頭
  assert.equal(result.contentType, 'audio/wav');
  assert.equal(result.extension, 'wav');
  assert.equal(result.body.subarray(0, 4).toString(), 'RIFF');
  assert.equal(result.body.subarray(8, 12).toString(), 'WAVE');
  assert.deepEqual(result.body.subarray(44), pcm);
});

test('Gemini provider passes a full WAV through untouched and omits speech_config without a voice', async () => {
  const wav = Buffer.concat([
    Buffer.from('RIFF', 'ascii'),
    Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  ]);
  let captured;
  const provider = new GeminiTtsProvider(
    {
      apiKey: 'gemini-key',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-3.1-flash-tts-preview',
      voice: '',
      instructions: '',
    },
    async (url, options) => {
      captured = { url, options };
      return new Response(
        JSON.stringify({
          steps: [
            { type: 'thought', content: [] },
            {
              type: 'model_output',
              content: [{ type: 'text', text: 'unexpected' }],
            },
            {
              type: 'model_output',
              content: [{ type: 'audio', data: wav.toString('base64') }],
            },
          ],
        }),
        { status: 200 },
      );
    },
  );

  const result = await provider.synthesize({ text: 'Hello.', model: '', voice: '' });

  assert.equal(captured.options.headers['x-goog-api-key'], 'gemini-key');
  const body = JSON.parse(captured.options.body);
  assert.equal(body.input, 'Hello.');
  assert.equal(body.generation_config.speech_config, undefined);
  // 已是完整 WAV（RIFF 開頭）時原樣回傳，不重包
  assert.deepEqual(result.body, wav);
});

test('Gemini provider rejects responses without audio data', async () => {
  const provider = new GeminiTtsProvider(
    {
      apiKey: 'gemini-key',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-3.1-flash-tts-preview',
      voice: 'Kore',
      instructions: '',
    },
    async () =>
      new Response(JSON.stringify({ steps: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  );
  await assert.rejects(
    provider.synthesize({ text: 'Hello.' }),
    /missing audio data/,
  );
});
