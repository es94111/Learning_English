import { ProxyAgent } from 'undici';
import {
  audioMimeTypeForFormat,
  kokoroNormalizationOptionsToApi,
  normalizeKokoroOptions,
} from './kokoro-options.js';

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

// 把 16-bit 單聲道 PCM 資料包上 WAV 檔頭（Gemini TTS 回傳的是 raw PCM，
// 需要自己加 header 才能當成音檔播放/儲存）。
function createWavFromPcm(pcm, sampleRate = 24_000) {
  const dataSize = pcm.length;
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
  pcm.copy(buffer, 44);
  return buffer;
}

function createSilentWav(durationMs = 120) {
  const sampleRate = 24_000;
  const samples = Math.floor((sampleRate * durationMs) / 1000);
  return createWavFromPcm(Buffer.alloc(samples * 2), sampleRate);
}

export class OpenAiTtsProvider {
  constructor(config, fetchImpl = fetch) {
    this.config = config;
    this.fetch = fetchImpl;
    this.name = 'openai';
    this.label = 'OpenAI TTS';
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
      throw await ttsHttpError(this.label, response);
    }
    return {
      body: Buffer.from(await response.arrayBuffer()),
      contentType: response.headers.get('content-type') || 'audio/mpeg',
      extension: 'mp3',
    };
  }
}

// 相容 OpenAI Audio API 的第三方服務：協定與 OpenAiTtsProvider 完全相同
// （POST {baseUrl}/audio/speech），只是以獨立 provider 身份出現在管理後台，
// 讓 baseUrl 可以直接在網頁設定，不用動環境變數。
export class OpenAiCompatibleTtsProvider extends OpenAiTtsProvider {
  constructor(config, fetchImpl = fetch) {
    super(config, fetchImpl);
    this.name = 'openai-compatible';
    this.label = 'OpenAI-compatible TTS';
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
    // 支援多組 API Key（逗號分隔）輪替：先建構唯一的 key 集合，並保留 config.apiKey
    // 作為第一把（相容既有單 key 設定）。429 限流時切到下一把 key 重試一次，避免
    // 單一 key 額度不足中止批次。keyIndex 是本次 provider 實例的「下一把要用的」游標。
    this.apiKeys = this.#buildApiKeys(config);
    this.keyIndex = 0;
  }

  // 把 config.apiKey（單把）與 config.apiKeys（逗號分隔多把）合併成去重後的 key 陣列。
  // 順序上 config.apiKey 優先，其後接 config.apiKeys 中不重複的其餘 key。
  #buildApiKeys(config) {
    const keys = [];
    const seen = new Set();
    const push = (key) => {
      const trimmed = (key || '').trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        keys.push(trimmed);
      }
    };
    push(config.apiKey);
    if (Array.isArray(config.apiKeys)) {
      for (const key of config.apiKeys) push(key);
    } else if (typeof config.apiKeys === 'string') {
      for (const key of config.apiKeys.split(',')) push(key);
    }
    return keys;
  }

  #nextKey() {
    if (this.apiKeys.length === 0) return null;
    const key = this.apiKeys[this.keyIndex % this.apiKeys.length];
    // 依序輪替，下次合成使用下一把 key（429 換 key 時由呼叫端再推一次）。
    this.keyIndex = (this.keyIndex + 1) % this.apiKeys.length;
    return key;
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

    // 最多嘗試一把 key；若因 429 限流且還有其他 key 可換，換下一把重試一次。
    const maxAttempts = Math.min(2, Math.max(1, this.apiKeys.length));
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const apiKey = this.#nextKey();
      if (!apiKey) {
        throw new Error('ElevenLabs synthesize requires an API key');
      }
      const response = await this.fetch(url, {
        method: 'POST',
        headers: {
          'xi-api-key': apiKey,
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
      });
      if (!response.ok) {
        const error = await ttsHttpError('ElevenLabs TTS', response);
        // 429 = 額度/限流：換下一把 key 重試；非 429 或已是最後一把則直接拋出。
        if (error.status !== 429 || attempt + 1 >= maxAttempts) throw error;
        continue;
      }
      return {
        body: Buffer.from(await response.arrayBuffer()),
        contentType: 'audio/mpeg',
        extension: 'mp3',
      };
    }
    // 不可達（for 迴圈至少執行一次，且非 429 會 throw）。
    throw new Error('ElevenLabs synthesize failed unexpectedly');
  }
}

export class KokoroTtsProvider {
  constructor(config, fetchImpl = fetch) {
    this.config = {
      ...config,
      ...normalizeKokoroOptions(config),
    };
    this.fetch = fetchImpl;
    this.name = 'kokoro';
    this.outputFormat = this.config.responseFormat;
    // Kokoro 常架在只能透過 Tailscale 之類私有網路連到的主機上；設定
    // KOKORO_PROXY_URL 時，改經由該 SOCKS5/HTTP proxy(例如同專案內的
    // Tailscale userspace-networking sidecar)發出這一個請求,不影響其他
    // provider 或 S3 的連線。
    this.dispatcher = config.proxyUrl ? new ProxyAgent(config.proxyUrl) : undefined;
  }

  async synthesize({ text, model, voice, speed, kokoroOptions }) {
    const options = {
      ...this.config,
      ...(kokoroOptions || {}),
    };
    const normalizedOptions = normalizeKokoroOptions(options);
    const headers = { 'Content-Type': 'application/json' };
    // Kokoro-FastAPI 自架時預設不需要驗證，但若架在需要驗證的反向代理後方，
    // 有設定 KOKORO_API_KEY 時仍會附上 Authorization。
    if (this.config.apiKey) {
      headers.Authorization = `Bearer ${this.config.apiKey}`;
    }
    const body = {
      model: model || this.config.model,
      voice: voice || this.config.voice,
      input: text,
      response_format: this.outputFormat,
      speed: speed ?? this.config.speed,
      stream: normalizedOptions.stream,
      return_download_link: normalizedOptions.returnDownloadLink,
      volume_multiplier: normalizedOptions.volumeMultiplier,
      normalization_options: kokoroNormalizationOptionsToApi(
        normalizedOptions.normalizationOptions,
      ),
    };
    if (normalizedOptions.downloadFormat) {
      body.download_format = normalizedOptions.downloadFormat;
    }
    if (normalizedOptions.langCode) {
      body.lang_code = normalizedOptions.langCode;
    }
    const response = await this.fetch(`${this.config.baseUrl}/audio/speech`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
      ...(this.dispatcher ? { dispatcher: this.dispatcher } : {}),
    });
    if (!response.ok) {
      throw await ttsHttpError('Kokoro TTS', response);
    }
    return {
      body: Buffer.from(await response.arrayBuffer()),
      contentType:
        response.headers.get('content-type') ||
        audioMimeTypeForFormat(this.outputFormat),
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

// Google Cloud Text-to-Speech (https://cloud.google.com/text-to-speech)。
// 呼叫 v1beta1 text:synthesize，回傳 JSON 內含 base64 的 audioContent。
// voice 為完整語音名稱（例如 en-US-Chirp3-HD-Aoede）；model 選填，設定時
// 傳入 voiceConfig.model（例如 gemini-tts）。
export class GoogleCloudTtsProvider {
  constructor(config, fetchImpl = fetch) {
    this.config = config;
    this.fetch = fetchImpl;
    this.name = 'google';
    this.outputFormat = 'mp3';
  }

  async synthesize({ text, model, voice }) {
    const voiceName = voice || this.config.voice;
    if (!voiceName) {
      throw new Error('Google Cloud TTS synthesize requires a voice name');
    }
    const body = {
      input: { text },
      voice: {
        languageCode: this.config.languageCode || 'en-US',
        name: voiceName,
      },
      audioConfig: { audioEncoding: 'MP3' },
    };
    const modelName = model || this.config.model;
    if (modelName) {
      // 語音名稱通常已內含模型（例如 Chirp3-HD）；model 只在需要明確指定
      // voiceConfig.model（例如 gemini-tts）時才送。
      body.voiceConfig = { model: modelName };
    }
    const response = await this.fetch(`${this.config.baseUrl}/text:synthesize`, {
      method: 'POST',
      headers: {
        'x-goog-api-key': this.config.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) {
      throw await ttsHttpError('Google Cloud TTS', response);
    }
    const json = await response.json();
    const audioContent = json?.audioContent;
    if (typeof audioContent !== 'string' || !audioContent) {
      throw new Error('Google Cloud TTS response missing audioContent');
    }
    return {
      body: Buffer.from(audioContent, 'base64'),
      contentType: 'audio/mpeg',
      extension: 'mp3',
    };
  }
}

// Gemini API 的 TTS 生成 (https://ai.google.dev/gemini-api/docs/speech-generation)，
// 走 v1beta interactions 端點，以 speech_config.voice 指定預設的 30 個語音之一。
// 回傳的 audio data 是 raw PCM（24kHz、16-bit、單聲道），需要包上 WAV 檔頭；
// 若上游已回傳含 RIFF 檔頭的完整 WAV 則原樣使用。
function extractGeminiAudio(json) {
  const steps = Array.isArray(json?.steps) ? json.steps : [];
  let audio = null;
  for (const step of steps) {
    if (step?.type !== 'model_output' || !Array.isArray(step.content)) continue;
    for (const entry of step.content) {
      if (entry && entry.type === 'audio' && typeof entry.data === 'string' && entry.data) {
        audio = entry;
      }
    }
  }
  return audio;
}

export class GeminiTtsProvider {
  constructor(config, fetchImpl = fetch) {
    this.config = config;
    this.fetch = fetchImpl;
    this.name = 'gemini';
    this.outputFormat = 'wav';
  }

  async synthesize({ text, model, voice, instructions }) {
    const modelName = model || this.config.model;
    if (!modelName) {
      throw new Error('Gemini TTS synthesize requires a model');
    }
    const prompt =
      instructions && instructions.trim()
        ? `${instructions.trim()}\n\nTTS the following text exactly: ${text}`
        : text;
    const speechConfig = [{ voice: voice || this.config.voice }];
    const body = {
      model: modelName,
      input: prompt,
      response_format: { type: 'audio' },
      generation_config: { speech_config: speechConfig },
    };
    if (!speechConfig[0].voice) {
      // 未指定語音時不送 speech_config，讓模型自行選擇預設語音。
      delete body.generation_config.speech_config;
    }
    const response = await this.fetch(`${this.config.baseUrl}/interactions`, {
      method: 'POST',
      headers: {
        'x-goog-api-key': this.config.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) {
      throw await ttsHttpError('Gemini TTS', response);
    }
    const json = await response.json();
    const audio = extractGeminiAudio(json);
    if (!audio) {
      throw new Error('Gemini TTS response missing audio data');
    }
    const pcm = Buffer.from(audio.data, 'base64');
    const bodyWithHeader =
      pcm.subarray(0, 4).toString('ascii') === 'RIFF'
        ? pcm
        : createWavFromPcm(pcm);
    return {
      body: bodyWithHeader,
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
  if (config.provider === 'openai-compatible') {
    return new OpenAiCompatibleTtsProvider(config.openaiCompat);
  }
  if (config.provider === 'google') {
    return new GoogleCloudTtsProvider(config.google);
  }
  if (config.provider === 'gemini') {
    return new GeminiTtsProvider(config.gemini);
  }
  return new OpenAiTtsProvider(config.openai);
}
