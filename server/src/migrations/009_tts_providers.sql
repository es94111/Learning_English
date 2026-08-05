-- 新增 TTS provider 的網頁可覆寫欄位（openai-compatible / google / gemini）。
-- 欄位留空表示「沿用環境變數」，行為與 008 的既有欄位一致。
ALTER TABLE tts_settings ADD COLUMN IF NOT EXISTS openai_compat_base_url TEXT NOT NULL DEFAULT '';
ALTER TABLE tts_settings ADD COLUMN IF NOT EXISTS openai_compat_api_key TEXT NOT NULL DEFAULT '';
ALTER TABLE tts_settings ADD COLUMN IF NOT EXISTS openai_compat_model TEXT NOT NULL DEFAULT '';
ALTER TABLE tts_settings ADD COLUMN IF NOT EXISTS openai_compat_voice TEXT NOT NULL DEFAULT '';

ALTER TABLE tts_settings ADD COLUMN IF NOT EXISTS google_api_key TEXT NOT NULL DEFAULT '';
ALTER TABLE tts_settings ADD COLUMN IF NOT EXISTS google_model TEXT NOT NULL DEFAULT '';
ALTER TABLE tts_settings ADD COLUMN IF NOT EXISTS google_voice TEXT NOT NULL DEFAULT '';
ALTER TABLE tts_settings ADD COLUMN IF NOT EXISTS google_language_code TEXT NOT NULL DEFAULT '';

ALTER TABLE tts_settings ADD COLUMN IF NOT EXISTS gemini_api_key TEXT NOT NULL DEFAULT '';
ALTER TABLE tts_settings ADD COLUMN IF NOT EXISTS gemini_model TEXT NOT NULL DEFAULT '';
ALTER TABLE tts_settings ADD COLUMN IF NOT EXISTS gemini_voice TEXT NOT NULL DEFAULT '';
