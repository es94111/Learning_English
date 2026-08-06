-- Kokoro 語音的單字／例句可各自設定語速倍率，留空則沿用共用的 kokoro_speed。
ALTER TABLE tts_settings ADD COLUMN IF NOT EXISTS kokoro_word_speed TEXT NOT NULL DEFAULT '';
ALTER TABLE tts_settings ADD COLUMN IF NOT EXISTS kokoro_example_speed TEXT NOT NULL DEFAULT '';
