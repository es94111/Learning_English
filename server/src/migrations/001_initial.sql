CREATE TABLE IF NOT EXISTS dictionary_entries (
  id TEXT PRIMARY KEY,
  lemma TEXT NOT NULL,
  part_of_speech TEXT NOT NULL,
  definition TEXT NOT NULL,
  examples JSONB NOT NULL DEFAULT '[]'::jsonb,
  syntactic_frames JSONB NOT NULL DEFAULT '[]'::jsonb,
  synonyms JSONB NOT NULL DEFAULT '[]'::jsonb,
  source_name TEXT NOT NULL,
  source_version TEXT NOT NULL,
  source_url TEXT NOT NULL,
  license_id TEXT NOT NULL,
  attribution TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dictionary_lemma
  ON dictionary_entries (lower(lemma));
CREATE INDEX IF NOT EXISTS idx_dictionary_pos_lemma
  ON dictionary_entries (part_of_speech, lower(lemma));

CREATE TABLE IF NOT EXISTS audio_assets (
  id TEXT PRIMARY KEY,
  text_hash TEXT NOT NULL,
  text_value TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  voice TEXT NOT NULL,
  instructions TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  byte_size BIGINT,
  sha256 TEXT,
  status TEXT NOT NULL CHECK (status IN ('generating', 'ready', 'failed')),
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audio_text_voice_status
  ON audio_assets (text_hash, voice, status);
