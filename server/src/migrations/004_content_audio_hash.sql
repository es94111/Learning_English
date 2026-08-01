ALTER TABLE content_items
  ADD COLUMN IF NOT EXISTS english_text_hash TEXT,
  ADD COLUMN IF NOT EXISTS example_text_hash TEXT;

CREATE INDEX IF NOT EXISTS idx_content_english_hash
  ON content_items (english_text_hash);
CREATE INDEX IF NOT EXISTS idx_content_example_hash
  ON content_items (example_text_hash);
