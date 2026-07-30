function booleanValue(value, fallback = false) {
  if (value == null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
}

function integerValue(value, fallback, { min, max }) {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isInteger(parsed)) return fallback;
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
  if (!['openai', 'elevenlabs', 'fake'].includes(ttsProvider)) {
    throw new Error('TTS_PROVIDER must be openai, elevenlabs or fake');
  }
  if (!['proxy', 'presigned'].includes(deliveryMode)) {
    throw new Error('AUDIO_DELIVERY_MODE must be proxy or presigned');
  }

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
      defaultVoice:
        env.TTS_VOICE ||
        (ttsProvider === 'elevenlabs'
          ? env.ELEVENLABS_VOICE_ID
          : env.OPENAI_TTS_VOICE) ||
        'marin',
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
  if (deliveryMode === 'presigned' && !config.s3.publicEndpoint) {
    throw new Error(
      'S3_PUBLIC_ENDPOINT is required when AUDIO_DELIVERY_MODE=presigned',
    );
  }
  return config;
}
