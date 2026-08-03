import { ProxyAgent } from 'undici';

// 把 HTTP 錯誤的 status／Retry-After 附到 Error 上（而不是只塞進 message 字串），
// 讓呼叫端（例如 tts-batch-job.js 的批次 worker）能判斷是否為可退避重試的限流
// 錯誤，行為對齊 server/public/admin.js 過去透過 /v1/admin/audio/synthesize 這層
// HTTP 路由取得的 429 + Retry-After。
async function ttsHttpError(providerLabel, response) {
  const detail = await response.text();
  const error = new Error(
    `${providerLabel} failed (${response.status}): ${detail.slice(0, 1000)}`,
  );
  error.status = response.status;
  const retryAfter = Number.parseInt(response.headers.get('retry-after') ?? '', 10);
  error.retryAfter = Number.isInteger(retryAfter) && retryAfter > 0 ? retryAfter : null;
  return error;
}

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
      throw await ttsHttpError('OpenAI TTS', response);
    }
    return {
      body: Buffer.from(await response.arrayBuffer()),
      contentType: response.headers.get('content-type') || 'audio/mpeg',
      extension: 'mp3',
    };
  }
}

export class ElevenLabsTtsProvider {
  constructor(config, fetchImpl = fetch) {
    this.config = config;
    this.fetch = fetchImpl;
    this.name = 'elevenlabs';
    // ElevenLabs output_format 形如 `mp3_44100_128`、`pcm_44100` 等；
    // 取首段作為副檔名與快取鍵的格式識別。
    this.outputFormat = (config.outputFormat || 'mp3_44100_128').split('_')[0];
  }

  async synthesize({ text, model, voice, instructions }) {
    const voiceId = voice || this.config.voice;
    if (!voiceId) {
      throw new Error('ElevenLabs synthesize requires a voice_id');
    }
    const url = new URL(
      `${this.config.baseUrl}/text-to-speech/${encodeURIComponent(voiceId)}`,
    );
    url.searchParams.set('output_format', this.config.outputFormat);

    const body = {
      text,
      model_id: model,
    };
    // ElevenLabs 沒有 OpenAI 風格的 instructions；把它放進 voice_settings
    // 的 style/emotion 對應欄位會破壞可重現性，故僅在設定明確提供時才傳。
    const voiceSettings =
      this.config.voiceSettings != null
        ? { ...this.config.voiceSettings }
        : null;
    if (instructions && instructions.trim() && voiceSettings) {
      voiceSettings.style = voiceSettings.style ?? 0;
    }
    if (voiceSettings) body.voice_settings = voiceSettings;

    const response = await this.fetch(url, {
      method: 'POST',
      headers: {
        'xi-api-key': this.config.apiKey,
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) {
      throw await ttsHttpError('ElevenLabs TTS', response);
    }
    return {
      body: Buffer.from(await response.arrayBuffer()),
      contentType: 'audio/mpeg',
      extension: 'mp3',
    };
  }
}

export class KokoroTtsProvider {
  constructor(config, fetchImpl = fetch) {
    this.config = config;
    this.fetch = fetchImpl;
    this.name = 'kokoro';
    this.outputFormat = config.responseFormat || 'mp3';
    // Kokoro 常架在只能透過 Tailscale 之類私有網路連到的主機上；設定
    // KOKORO_PROXY_URL 時，改經由該 SOCKS5/HTTP proxy(例如同專案內的
    // Tailscale userspace-networking sidecar)發出這一個請求,不影響其他
    // provider 或 S3 的連線。
    this.dispatcher = config.proxyUrl ? new ProxyAgent(config.proxyUrl) : undefined;
  }

  async synthesize({ text, model, voice, speed }) {
    const headers = { 'Content-Type': 'application/json' };
    // Kokoro-FastAPI 自架時預設不需要驗證，但若架在需要驗證的反向代理後方，
    // 有設定 KOKORO_API_KEY 時仍會附上 Authorization。
    if (this.config.apiKey) {
      headers.Authorization = `Bearer ${this.config.apiKey}`;
    }
    const response = await this.fetch(`${this.config.baseUrl}/audio/speech`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: model || this.config.model,
        voice: voice || this.config.voice,
        input: text,
        response_format: this.outputFormat,
        speed: speed || this.config.speed,
      }),
      signal: AbortSignal.timeout(120_000),
      ...(this.dispatcher ? { dispatcher: this.dispatcher } : {}),
    });
    if (!response.ok) {
      throw await ttsHttpError('Kokoro TTS', response);
    }
    return {
      body: Buffer.from(await response.arrayBuffer()),
      contentType: response.headers.get('content-type') || 'audio/mpeg',
      extension: this.outputFormat,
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
  if (config.provider === 'elevenlabs') {
    return new ElevenLabsTtsProvider(config.elevenlabs);
  }
  if (config.provider === 'kokoro') {
    return new KokoroTtsProvider(config.kokoro);
  }
  return new OpenAiTtsProvider(config.openai);
}
