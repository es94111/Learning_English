-- Kokoro-FastAPI OpenAI 相容 speech request 的可覆寫選項。
-- 欄位留空表示沿用環境變數；normalization_options 以 JSON 物件保存。
ALTER TABLE tts_settings ADD COLUMN IF NOT EXISTS kokoro_response_format TEXT NOT NULL DEFAULT '';
ALTER TABLE tts_settings ADD COLUMN IF NOT EXISTS kokoro_download_format TEXT NOT NULL DEFAULT '';
ALTER TABLE tts_settings ADD COLUMN IF NOT EXISTS kokoro_speed TEXT NOT NULL DEFAULT '';
ALTER TABLE tts_settings ADD COLUMN IF NOT EXISTS kokoro_stream TEXT NOT NULL DEFAULT '';
ALTER TABLE tts_settings ADD COLUMN IF NOT EXISTS kokoro_return_download_link TEXT NOT NULL DEFAULT '';
ALTER TABLE tts_settings ADD COLUMN IF NOT EXISTS kokoro_lang_code TEXT NOT NULL DEFAULT '';
ALTER TABLE tts_settings ADD COLUMN IF NOT EXISTS kokoro_volume_multiplier TEXT NOT NULL DEFAULT '';
ALTER TABLE tts_settings ADD COLUMN IF NOT EXISTS kokoro_normalization_options TEXT NOT NULL DEFAULT '';
