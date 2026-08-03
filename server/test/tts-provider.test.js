import assert from 'node:assert/strict';
import test from 'node:test';
import { ProxyAgent } from 'undici';

import {
  FakeTtsProvider,
  OpenAiTtsProvider,
  ElevenLabsTtsProvider,
  KokoroTtsProvider,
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
