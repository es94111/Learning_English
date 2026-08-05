import assert from 'node:assert/strict';
import test from 'node:test';

import { normalizeSpeechText, sha256Hex } from '../src/audio-key.js';
import { failStaleTtsBatchJobs } from '../src/db.js';
import { createTtsBatchJobRunner } from '../src/tts-batch-job.js';

function contentRow(overrides) {
  return {
    id: 'item-1',
    content_type: 'word',
    title: 'Untitled',
    english: '',
    chinese: '',
    part_of_speech: '',
    definition: '',
    explanation: '',
    example_sentence: '',
    example_translation: '',
    additional_examples: [],
    difficulty: 1,
    tags: [],
    source_name: '',
    source_url: '',
    source_record_id: '',
    license_id: '',
    attribution: '',
    status: 'published',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

// 只實作 tts-batch-job.js 實際會用到的 SQL 形狀，不是完整的 Postgres 模擬。
function createFakePool({ contentItems = [], readyTextHashes = new Set() } = {}) {
  const jobs = new Map();
  return {
    jobs,
    async query(sql, values = []) {
      if (sql.includes('INSERT INTO tts_batch_jobs')) {
        const [id, scope, contentIds, filterQ, filterType, filterStatus, limitCount, createdBy] = values;
        const row = {
          id,
          scope,
          content_ids: contentIds ? JSON.parse(contentIds) : null,
          filter_q: filterQ,
          filter_type: filterType,
          filter_status: filterStatus,
          status: 'queued',
          total_count: 0,
          done_count: 0,
          generated_count: 0,
          already_ready_count: 0,
          failed_count: 0,
          limit_count: limitCount ?? null,
          cancel_requested: false,
          error_message: null,
          created_by: createdBy,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          finished_at: null,
        };
        jobs.set(id, row);
        // 回傳獨立複本，不要回傳 jobs Map 裡那個之後會被 UPDATE 原地修改的物件
        // 參考——真正的 pg driver 每次查詢都回傳獨立的一份資料。
        return { rows: [{ ...row }] };
      }
      if (sql.includes('cancel_requested = true')) {
        const [id] = values;
        const row = jobs.get(id);
        if (!row) return { rows: [] };
        row.cancel_requested = true;
        row.updated_at = new Date().toISOString();
        return { rows: [{ ...row }] };
      }
      if (sql.includes("status = 'failed'") && sql.includes('WHERE status IN')) {
        let count = 0;
        for (const row of jobs.values()) {
          if (['queued', 'scanning', 'running'].includes(row.status)) {
            row.status = 'failed';
            row.error_message = '伺服器重新啟動，批次處理已中斷';
            row.finished_at = new Date().toISOString();
            count += 1;
          }
        }
        return { rows: [], rowCount: count };
      }
      if (sql.includes('error_message = $3')) {
        const [id, status, errorMessage] = values;
        const row = jobs.get(id);
        if (!row) return { rows: [] };
        row.status = status;
        row.error_message = errorMessage;
        row.finished_at = new Date().toISOString();
        row.updated_at = new Date().toISOString();
        return { rows: [{ ...row }] };
      }
      if (sql.includes('SET status = COALESCE')) {
        const [id, status, totalCount, doneCount, generatedCount, alreadyReadyCount, failedCount] =
          values;
        const row = jobs.get(id);
        if (!row) return { rows: [] };
        if (status != null) row.status = status;
        if (totalCount != null) row.total_count = totalCount;
        if (doneCount != null) row.done_count = doneCount;
        if (generatedCount != null) row.generated_count = generatedCount;
        if (alreadyReadyCount != null) row.already_ready_count = alreadyReadyCount;
        if (failedCount != null) row.failed_count = failedCount;
        row.updated_at = new Date().toISOString();
        return { rows: [{ ...row }] };
      }
      if (sql.includes('ORDER BY created_at DESC LIMIT 1')) {
        const rows = [...jobs.values()].sort(
          (a, b) => new Date(b.created_at) - new Date(a.created_at),
        );
        return { rows: rows.length ? [{ ...rows[0] }] : [] };
      }
      if (sql.includes('DISTINCT text_hash')) {
        const [hashes] = values;
        return {
          rows: hashes.filter((hash) => readyTextHashes.has(hash)).map((text_hash) => ({ text_hash })),
        };
      }
      if (sql.includes('FROM content_items') && sql.includes('id = ANY')) {
        const [ids] = values;
        const idSet = new Set(ids);
        return { rows: contentItems.filter((item) => idSet.has(item.id)) };
      }
      if (sql.includes('FROM content_items') && sql.includes('ILIKE')) {
        return { rows: contentItems };
      }
      throw new Error(`Unexpected SQL in fake pool: ${sql}`);
    },
  };
}

function textHash(text) {
  return sha256Hex(normalizeSpeechText(text));
}

async function waitForStatus(runner, statuses, { timeoutMs = 2000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const job = await runner.getCurrent();
    if (job && statuses.includes(job.status)) return job;
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for status in [${statuses.join(', ')}], got ${job?.status}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

test('runs a selected-scope job to completion with correct progress counts', async () => {
  const pool = createFakePool({
    contentItems: [
      contentRow({ id: 'item-1', title: 'Apple', english: 'Apple' }),
      contentRow({ id: 'item-2', title: 'Banana', english: 'Banana' }),
    ],
    readyTextHashes: new Set([textHash('Apple')]),
  });
  const synthesized = [];
  const audioService = {
    async synthesize({ text }) {
      synthesized.push(text);
      return { asset: { id: text }, generated: true, pending: false };
    },
  };
  const runner = createTtsBatchJobRunner({ pool, audioService });

  const { conflict, job: created } = await runner.start({
    scope: 'selected',
    ids: ['item-1', 'item-2'],
  });
  assert.equal(conflict, false);

  const finished = await waitForStatus(runner, ['completed', 'failed', 'cancelled']);
  assert.equal(finished.id, created.id);
  assert.equal(finished.status, 'completed');
  assert.equal(finished.totalCount, 2);
  assert.equal(finished.doneCount, 2);
  assert.equal(finished.alreadyReadyCount, 1);
  assert.equal(finished.generatedCount, 1);
  assert.equal(finished.failedCount, 0);
  assert.ok(finished.finishedAt);
  assert.deepEqual(synthesized, ['Banana']);
});

test('limits a job to the specified number of speech tasks', async () => {
  const pool = createFakePool({
    contentItems: [
      contentRow({ id: 'item-1', title: 'Apple', english: 'Apple' }),
      contentRow({ id: 'item-2', title: 'Banana', english: 'Banana' }),
      contentRow({ id: 'item-3', title: 'Cherry', english: 'Cherry' }),
    ],
  });
  const synthesized = [];
  const audioService = {
    async synthesize({ text }) {
      synthesized.push(text);
      return { asset: { id: text }, generated: true, pending: false };
    },
  };
  const runner = createTtsBatchJobRunner({ pool, audioService });

  const { job: created } = await runner.start({
    scope: 'selected',
    ids: ['item-1', 'item-2', 'item-3'],
    limit: 2,
  });
  assert.equal(created.limit, 2);

  const finished = await waitForStatus(runner, ['completed', 'failed', 'cancelled']);
  assert.equal(finished.status, 'completed');
  assert.equal(finished.totalCount, 2);
  assert.equal(finished.doneCount, 2);
  assert.equal(finished.generatedCount, 2);
  assert.deepEqual(synthesized, ['Apple', 'Banana']);
});

test('rejects starting a second job while one is already active', async () => {
  const pool = createFakePool({
    contentItems: [contentRow({ id: 'item-1', title: 'Apple', english: 'Apple' })],
  });
  const audioService = {
    async synthesize() {
      return { asset: {}, generated: true, pending: false };
    },
  };
  const runner = createTtsBatchJobRunner({ pool, audioService });

  const first = await runner.start({ scope: 'selected', ids: ['item-1'] });
  assert.equal(first.conflict, false);
  const second = await runner.start({ scope: 'selected', ids: ['item-1'] });
  assert.equal(second.conflict, true);
  assert.equal(second.job.id, first.job.id);

  await waitForStatus(runner, ['completed', 'failed', 'cancelled']);
});

test('cancelling a job before it starts synthesizing marks it cancelled without generating anything', async () => {
  const pool = createFakePool({
    contentItems: [
      contentRow({ id: 'item-1', title: 'Apple', english: 'Apple' }),
      contentRow({ id: 'item-2', title: 'Banana', english: 'Banana' }),
    ],
  });
  const synthesized = [];
  const audioService = {
    async synthesize({ text }) {
      synthesized.push(text);
      return { asset: {}, generated: true, pending: false };
    },
  };
  const runner = createTtsBatchJobRunner({ pool, audioService });

  const { job } = await runner.start({ scope: 'selected', ids: ['item-1', 'item-2'] });
  const cancelled = await runner.cancel(job.id);
  assert.equal(cancelled.id, job.id);
  assert.equal(cancelled.cancelRequested, true);

  const finished = await waitForStatus(runner, ['completed', 'failed', 'cancelled']);
  assert.equal(finished.status, 'cancelled');
  assert.deepEqual(synthesized, []);
});

test('marks the job failed when loading content items throws', async () => {
  const pool = createFakePool({});
  const originalQuery = pool.query;
  pool.query = async (sql, values) => {
    if (sql.includes('FROM content_items') && sql.includes('id = ANY')) {
      throw new Error('content query exploded');
    }
    return originalQuery(sql, values);
  };

  const audioService = { async synthesize() {} };
  const runner = createTtsBatchJobRunner({ pool, audioService });

  const { job } = await runner.start({ scope: 'selected', ids: ['item-1'] });
  const finished = await waitForStatus(runner, ['completed', 'failed', 'cancelled']);
  assert.equal(finished.id, job.id);
  assert.equal(finished.status, 'failed');
  assert.match(finished.errorMessage, /content query exploded/);
});

test('failStaleTtsBatchJobs marks non-terminal jobs failed and leaves terminal ones alone', async () => {
  const pool = createFakePool({});
  await pool.query('INSERT INTO tts_batch_jobs (id, scope, content_ids, filter_q, filter_type, filter_status, created_by)', [
    'running-job',
    'selected',
    null,
    '',
    '',
    '',
    null,
  ]);
  await pool.query('INSERT INTO tts_batch_jobs (id, scope, content_ids, filter_q, filter_type, filter_status, created_by)', [
    'done-job',
    'selected',
    null,
    '',
    '',
    '',
    null,
  ]);
  pool.jobs.get('done-job').status = 'completed';

  const changed = await failStaleTtsBatchJobs(pool);
  assert.equal(changed, 1);
  assert.equal(pool.jobs.get('running-job').status, 'failed');
  assert.equal(pool.jobs.get('done-job').status, 'completed');
});
