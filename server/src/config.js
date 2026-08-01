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
      // defaultVoice 是快取/查詢用的「voice slot」，非實際打給 provider 的
      // voice id(那個走各 provider 自己的 xxx.voice，見下方)。預設仍會跟著
      // provider 專屬的 voice env 變動，維持既有部署不必改任何設定就相容；
      // 要切換 TTS_PROVIDER 又想讓 /v1/audio/resolve 繼續配對到舊語音時，
      // 顯式設定 TTS_VOICE_SLOT 把它釘住，不要讓它隨 provider 一起變。
      defaultVoice,
      // resolveVoices 是查詢時實際比對的 voice 清單:預設只有 defaultVoice
      // 自己;額外用 TTS_VOICE_SLOT_ALIASES(逗號分隔)列出其他仍想繼續被
      // /v1/audio/resolve 與後台內容列表找到的舊 voice slot(例如切換
      // provider 前用過的值),讓不同 provider 產生的語音可以同時可見,不會
      // 因為切換 TTS_PROVIDER 或改 TTS_VOICE_SLOT 而互相蓋掉彼此的可見性。
      // 新產生的語音仍只會標記 defaultVoice 這一個值,resolveVoices 只影響
      // 查詢/篩選,不影響合成。
      resolveVoices: [
        ...new Set([
          defaultVoice,
          ...(env.TTS_VOICE_SLOT_ALIASES || '')
            .split(',')
            .map((voice) => voice.trim())
            .filter(Boolean),
        ]),
      ],
      openai: {
        apiKey: env.OPENAI_API_KEY || '',
        baseUrl: (env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, ''),
        model: env.OPENAI_TTS_MODEL || 'gpt-4o-mini-tts',
        voice: env.OPENAI_TTS_VOICE || 'marin',
        instructions:
          env.OPENAI_TTS_INSTRUCTIONS ||
          'Speak clear, natural American English for a language learner.',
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
