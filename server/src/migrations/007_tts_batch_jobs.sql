-- Server-side background job tracking for the admin "batch produce speech"
-- feature (see server/src/tts-batch-job.js). Only the latest row matters for
-- the admin UI, which polls it to resume showing progress after a reload.
CREATE TABLE IF NOT EXISTS tts_batch_jobs (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('selected', 'filter')),
  content_ids JSONB,
  filter_q TEXT NOT NULL DEFAULT '',
  filter_type TEXT NOT NULL DEFAULT '',
  filter_status TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'scanning', 'running', 'completed', 'cancelled', 'failed')),
  total_count INTEGER NOT NULL DEFAULT 0,
  done_count INTEGER NOT NULL DEFAULT 0,
  generated_count INTEGER NOT NULL DEFAULT 0,
  already_ready_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  cancel_requested BOOLEAN NOT NULL DEFAULT false,
  error_message TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_tts_batch_jobs_created_at
  ON tts_batch_jobs (created_at DESC);
