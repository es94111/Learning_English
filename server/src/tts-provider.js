function createSilentWav(durationMs = 120) {
  const sampleRate = 24_000;
  const samples = Math.floor((sampleRate * durationMs) / 1000);
  const dataSize = samples * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  return buffer;
}

export class OpenAiTtsProvider {
  constructor(config, fetchImpl = fetch) {
    this.config = config;
    this.fetch = fetchImpl;
    this.name = 'openai';
    this.outputFormat = 'mp3';
  }

  async synthesize({ text, model, voice, instructions }) {
    const response = await this.fetch(
      `${this.config.baseUrl}/audio/speech`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.config.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          voice,
          input: text,
          instructions,
          response_format: 'mp3',
        }),
        signal: AbortSignal.timeout(120_000),
      },
    );
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(
        `OpenAI TTS failed (${response.status}): ${detail.slice(0, 1000)}`,
      );
    }
    return {
      body: Buffer.from(await response.arrayBuffer()),
      contentType: response.headers.get('content-type') || 'audio/mpeg',
      extension: 'mp3',
    };
  }
}

export class FakeTtsProvider {
  constructor() {
    this.name = 'fake';
    this.outputFormat = 'wav';
  }

  async synthesize() {
    return {
      body: createSilentWav(),
      contentType: 'audio/wav',
      extension: 'wav',
    };
  }
}

export function createTtsProvider(config) {
  if (config.provider === 'fake') return new FakeTtsProvider();
  return new OpenAiTtsProvider(config.openai);
}
