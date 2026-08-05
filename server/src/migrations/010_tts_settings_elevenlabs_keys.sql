-- 新增 ElevenLabs 多組 API Key（逗號分隔）與批次語音任務上限欄位。
-- elevenlabs_api_keys 存逗號分隔字串，多把金鑰輪替使用避免單一 key 額度不足中斷；
-- 留空表示沿用環境變數 ELEVENLABS_API_KEY / ELEVENLABS_API_KEYS。
ALTER TABLE tts_settings ADD COLUMN IF NOT EXISTS elevenlabs_api_keys TEXT NOT NULL DEFAULT '';

-- 批次語音任務的上限（限制要產生幾筆語音）；NULL = 不限制（處理全部）。
ALTER TABLE tts_batch_jobs ADD COLUMN IF NOT EXISTS limit_count INTEGER;
