function booleanValue(value, fallback = false) {
  if (value == null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
}

function integerValue(value, fallback, { min, max }) {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isInteger(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function floatValue(value, fallback, { min, max }) {
  const parsed = Number.parseFloat(value ?? '');
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function required(name, value) {
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function parseOrigins(value) {
  if (!value || value.trim() === '*') return true;
  return value.split(',').map((origin) => origin.trim()).filter(Boolean);
}

function parseVoiceSettings(value) {
  if (!value || value.trim() === '') return null;
  try {
    const parsed = JSON.parse(value);
    if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('must be a JSON object');
    }
    return parsed;
  } catch (error) {
    throw new Error(`ELEVENLABS_VOICE_SETTINGS is invalid: ${error.message}`);
  }
}

export function loadConfig(env = process.env) {
  const ttsProvider = env.TTS_PROVIDER || 'openai';
  const deliveryMode = env.AUDIO_DELIVERY_MODE || 'proxy';
  if (!['openai', 'elevenlabs', 'kokoro', 'fake'].includes(ttsProvider)) {
    throw new Error('TTS_PROVIDER must be openai, elevenlabs, kokoro or fake');
  }
  if (!['proxy', 'presigned'].includes(deliveryMode)) {
    throw new Error('AUDIO_DELIVERY_MODE must be proxy or presigned');
  }

  const defaultVoice =
    env.TTS_VOICE_SLOT ||
    env.TTS_VOICE ||
    (ttsProvider === 'elevenlabs'
      ? env.ELEVENLABS_VOICE_ID
      : ttsProvider === 'kokoro'
        ? env.KOKORO_VOICE
        : env.OPENAI_TTS_VOICE) ||
    'marin';

  const config = {
    host: env.HOST || '0.0.0.0',
    port: integerValue(env.PORT, 8080, { min: 1, max: 65535 }),
    publicBaseUrl: (env.PUBLIC_BASE_URL || '').replace(/\/$/, ''),
    logLevel: env.LOG_LEVEL || 'info',
    trustProxy: booleanValue(env.TRUST_PROXY),
    corsOrigins: parseOrigins(env.CORS_ORIGINS),
    database: {
      url: required('DATABASE_URL', env.DATABASE_URL),
      ssl: booleanValue(env.DATABASE_SSL),
    },
    s3: {
      endpoint: required('S3_ENDPOINT', env.S3_ENDPOINT),
      publicEndpoint: env.S3_PUBLIC_ENDPOINT || '',
      region: env.S3_REGION || 'us-east-1',
      bucket: env.S3_BUCKET || 'recallloop-audio',
      accessKeyId: required('S3_ACCESS_KEY_ID', env.S3_ACCESS_KEY_ID),
      secretAccessKey: required('S3_SECRET_ACCESS_KEY', env.S3_SECRET_ACCESS_KEY),
      forcePathStyle: booleanValue(env.S3_FORCE_PATH_STYLE, true),
      deliveryMode,
      presignTtlSeconds: integerValue(
        env.S3_PRESIGN_TTL_SECONDS,
        3600,
        { min: 60, max: 86400 },
      ),
    },
    tts: {
      provider: ttsProvider,
      maxTextLength: integerValue(
        env.MAX_TTS_TEXT_LENGTH,
        2000,
        { min: 1, max: 10000 },
      ),
      // defaultVoice 是新產生語音時記錄在 audio_assets.voice 的標籤,單純用來
      // 顯示/除錯(見 /v1/audio/voice 與管理後台內容列表),不影響查詢:
      // /v1/audio/resolve 等端點不比對 voice,只要文字有任一筆已完成的語音就會
      // 回傳,因此不管環境變數怎麼設定都不會讓既有語音在查詢端消失。預設仍會
      // 跟著 provider 專屬的 voice env 變動;想讓這個標籤獨立於目前 provider
      // 之外時,顯式設定 TTS_VOICE_SLOT。
      defaultVoice,
      openai: {
        apiKey: env.OPENAI_API_KEY || '',
        baseUrl: (env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, ''),
        model: env.OPENAI_TTS_MODEL || 'gpt-4o-mini-tts',
        voice: env.OPENAI_TTS_VOICE || 'marin',
        instructions:
          env.OPENAI_TTS_INSTRUCTIONS ||
          'Speak clear, natural American English for a language learner. ' +
            'When the input is a single word or short phrase given without a ' +
            'surrounding sentence, read it like a neutral dictionary entry: ' +
            'use the standard American-English pronunciation with correct ' +
            'primary stress, flat even pitch, and no emphasis. Do not use a ' +
            'rising or falling question intonation and do not perform a ' +
            'dramatic, excited, or exclamatory reading.',
      },
      elevenlabs: {
        apiKey: env.ELEVENLABS_API_KEY || '',
        baseUrl: (env.ELEVENLABS_BASE_URL || 'https://api.elevenlabs.io/v1').replace(/\/$/, ''),
        model: env.ELEVENLABS_MODEL || 'eleven_multilingual_v2',
        voice: env.ELEVENLABS_VOICE_ID || '',
        outputFormat: env.ELEVENLABS_OUTPUT_FORMAT || 'mp3_44100_128',
        voiceSettings: parseVoiceSettings(env.ELEVENLABS_VOICE_SETTINGS),
      },
      // TTS_PROVIDER=kokoro 時改用自架的 Kokoro-FastAPI
      // (https://github.com/remsky/Kokoro-FastAPI)，走與 OpenAI 相容的
      // /audio/speech 端點，可指定 voice 與 speed。
      kokoro: {
        baseUrl: (env.KOKORO_BASE_URL || 'http://localhost:8880/v1').replace(/\/$/, ''),
        apiKey: env.KOKORO_API_KEY || '',
        model: env.KOKORO_MODEL || 'kokoro',
        voice: env.KOKORO_VOICE || '',
        responseFormat: env.KOKORO_RESPONSE_FORMAT || 'mp3',
        speed: floatValue(env.KOKORO_SPEED, 1, { min: 0.25, max: 4 }),
        // 選填。KOKORO_BASE_URL 若指向只能透過私有網路(例如 Tailscale)才連得到
        // 的主機，設定這個 SOCKS5/HTTP proxy 位址(例如
        // http://tailscale.zeabur.internal:1055)讓合成請求改走該 proxy。
        proxyUrl: env.KOKORO_PROXY_URL || '',
      },
    },
    adminApiKey: required('ADMIN_API_KEY', env.ADMIN_API_KEY),
    admin: {
      email: (env.ADMIN_EMAIL || 'admin@recallloop.local').trim().toLowerCase(),
      password: env.ADMIN_PASSWORD || env.ADMIN_API_KEY,
    },
    turnstile: {
      // 選填。留空時管理員登入不會要求 Turnstile 驗證。
      secret: env.TURNSTILE_SECRET || '',
    },
  };

  if (config.adminApiKey.length < 32) {
    throw new Error('ADMIN_API_KEY must contain at least 32 characters');
  }
  if (config.admin.password.length < 12) {
    throw new Error('ADMIN_PASSWORD must contain at least 12 characters');
  }
  if (ttsProvider === 'openai' && !config.tts.openai.apiKey) {
    throw new Error('OPENAI_API_KEY is required when TTS_PROVIDER=openai');
  }
  if (ttsProvider === 'elevenlabs') {
    if (!config.tts.elevenlabs.apiKey) {
      throw new Error('ELEVENLABS_API_KEY is required when TTS_PROVIDER=elevenlabs');
    }
    if (!config.tts.elevenlabs.voice) {
      throw new Error('ELEVENLABS_VOICE_ID is required when TTS_PROVIDER=elevenlabs');
    }
  }
  if (ttsProvider === 'kokoro' && !config.tts.kokoro.voice) {
    throw new Error('KOKORO_VOICE is required when TTS_PROVIDER=kokoro');
  }
  if (deliveryMode === 'presigned' && !config.s3.publicEndpoint) {
    throw new Error(
      'S3_PUBLIC_ENDPOINT is required when AUDIO_DELIVERY_MODE=presigned',
    );
  }
  return config;
}
