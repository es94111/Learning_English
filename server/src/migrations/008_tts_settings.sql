-- 管理後台可覆寫的 TTS 設定（單列 singleton）。欄位留空表示「沿用環境變數」；
-- 只有管理員在網頁上明確儲存的值才會寫入這裡，優先於 TTS_PROVIDER /
-- OPENAI_* / ELEVENLABS_* / KOKORO_* 等環境變數。
CREATE TABLE IF NOT EXISTS tts_settings (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  provider TEXT NOT NULL DEFAULT '',
  openai_api_key TEXT NOT NULL DEFAULT '',
  openai_model TEXT NOT NULL DEFAULT '',
  openai_voice TEXT NOT NULL DEFAULT '',
  elevenlabs_api_key TEXT NOT NULL DEFAULT '',
  elevenlabs_model TEXT NOT NULL DEFAULT '',
  elevenlabs_voice TEXT NOT NULL DEFAULT '',
  kokoro_base_url TEXT NOT NULL DEFAULT '',
  kokoro_api_key TEXT NOT NULL DEFAULT '',
  kokoro_model TEXT NOT NULL DEFAULT '',
  kokoro_voice TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO tts_settings (singleton)
VALUES (TRUE)
ON CONFLICT (singleton) DO NOTHING;
