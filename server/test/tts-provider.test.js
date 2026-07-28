import assert from 'node:assert/strict';
import test from 'node:test';

import { FakeTtsProvider, OpenAiTtsProvider } from '../src/tts-provider.js';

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

test('fake provider returns a valid WAV container for local smoke tests', async () => {
  const result = await new FakeTtsProvider().synthesize();
  assert.equal(result.contentType, 'audio/wav');
  assert.equal(result.body.subarray(0, 4).toString(), 'RIFF');
  assert.equal(result.body.subarray(8, 12).toString(), 'WAVE');
});
