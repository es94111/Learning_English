ALTER TABLE content_items
  ADD COLUMN IF NOT EXISTS additional_examples JSONB NOT NULL DEFAULT '[]'::jsonb;
