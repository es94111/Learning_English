import { createId } from './auth.js';
import { normalizeSpeechText, sha256Hex } from './audio-key.js';
import { exportAdminContent, findContentItemsByIds } from './admin-routes.js';
import {
  finishTtsBatchJob,
  findLatestTtsBatchJob,
  findReadyAudioTextHashes,
  insertTtsBatchJob,
  requestTtsBatchJobCancel,
  updateTtsBatchJobProgress,
} from './db.js';
import { buildBatchTtsTasks } from './tts-batch-tasks.js';

// 沿用 server/public/admin.js 舊版 executeBatchTts() 驗證過的併發數與 429 退避
// 參數（BATCH_TTS_CONCURRENCY / BATCH_TTS_SYNTHESIZE_DELAY_MS / BATCH_TTS_MAX_RETRIES）。
const CONCURRENCY = 5;
const MAX_RETRIES = 3;
const RETRY_BASE_DELAY_MS = 2200;
// 進度寫回 DB 的節流間隔：批次量大時避免每完成一筆就打一次 UPDATE。
const PROGRESS_WRITE_THROTTLE_MS = 500;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function publicTtsBatchJob(row) {
  if (!row) return null;
  return {
    id: row.id,
    scope: row.scope,
    status: row.status,
    totalCount: row.total_count,
    doneCount: row.done_count,
    generatedCount: row.generated_count,
    alreadyReadyCount: row.already_ready_count,
    failedCount: row.failed_count,
    // 使用者指定的語音任務上限（NULL = 不限制，處理全部）。
    limit: row.limit_count ?? null,
    cancelRequested: row.cancel_requested,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    finishedAt: row.finished_at,
  };
}

// 單一行程內的批次語音 job runner：同一時間只允許一個 job 執行（比照舊版前端
// 「已有批次語音處理進行中」的限制，現在改由 server 統一把關），進度落地在
// tts_batch_jobs 供管理後台輪詢／重新整理後續看。行程重啟會遺失 in-memory 狀態,
// 由 db.js 的 failStaleTtsBatchJobs() 在啟動時把中斷的 job 標成失敗。
export function createTtsBatchJobRunner({ pool, audioService }) {
  let active = null; // { id, cancelRequested }

  async function loadItems(job) {
    if (job.scope === 'selected') {
      const ids = Array.isArray(job.content_ids) ? job.content_ids : [];
      return findContentItemsByIds(pool, ids);
    }
    const items = [];
    let offset = 0;
    for (;;) {
      const data = await exportAdminContent(pool, {
        q: job.filter_q,
        type: job.filter_type,
        status: job.filter_status,
        offset,
      });
      items.push(...data.items);
      offset += data.items.length;
      if (!data.hasMore) break;
    }
    return items;
  }

  async function synthesizeWithRetry(text) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await audioService.synthesize({ text });
        return;
      } catch (error) {
        if (error.status !== 429 || attempt >= MAX_RETRIES) throw error;
        const waitMs = (error.retryAfter ?? RETRY_BASE_DELAY_MS / 1000) * 1000 + 1000;
        await sleep(waitMs);
      }
    }
  }

  async function runJob(job) {
    const state = { id: job.id, cancelRequested: false };
    active = state;
    try {
      await updateTtsBatchJobProgress(pool, job.id, { status: 'scanning' });

      const items = await loadItems(job);
      let tasks = buildBatchTtsTasks(items);

      // 使用者指定的語音任務上限：限制只產生前 N 段音訊文字（單字＋例句＋例句
      // 單字都算一段），避免一次產生全部語音。
      if (Number.isInteger(job.limit_count) && job.limit_count > 0) {
        tasks = tasks.slice(0, job.limit_count);
      }

      const hashByNormalizedText = new Map();
      for (const task of tasks) {
        const normalized = normalizeSpeechText(task.text);
        if (!hashByNormalizedText.has(normalized)) {
          hashByNormalizedText.set(normalized, sha256Hex(normalized));
        }
      }
      const readyHashes = await findReadyAudioTextHashes(pool, [
        ...hashByNormalizedText.values(),
      ]);
      const isMissing = (text) =>
        !readyHashes.has(hashByNormalizedText.get(normalizeSpeechText(text)));

      const alreadyReady = tasks.reduce(
        (count, task) => count + (isMissing(task.text) ? 0 : 1),
        0,
      );

      await updateTtsBatchJobProgress(pool, job.id, {
        status: 'running',
        totalCount: tasks.length,
        alreadyReadyCount: alreadyReady,
        doneCount: alreadyReady,
      });

      if (!tasks.length || state.cancelRequested) {
        await finishTtsBatchJob(pool, job.id, {
          status: state.cancelRequested ? 'cancelled' : 'completed',
        });
        return;
      }

      let doneCount = alreadyReady;
      let generatedCount = 0;
      let failedCount = 0;
      let lastWriteAt = 0;
      const persist = async (force) => {
        const now = Date.now();
        if (!force && now - lastWriteAt < PROGRESS_WRITE_THROTTLE_MS) return;
        lastWriteAt = now;
        await updateTtsBatchJobProgress(pool, job.id, {
          doneCount,
          generatedCount,
          alreadyReadyCount: alreadyReady,
          failedCount,
        });
      };

      let nextIndex = 0;
      async function worker() {
        while (!state.cancelRequested) {
          const index = nextIndex;
          nextIndex += 1;
          if (index >= tasks.length) return;
          const task = tasks[index];
          if (!isMissing(task.text)) continue;
          try {
            await synthesizeWithRetry(task.text);
            generatedCount += 1;
          } catch {
            failedCount += 1;
          }
          doneCount += 1;
          await persist(false);
        }
      }

      const workerCount = Math.min(CONCURRENCY, tasks.length);
      await Promise.all(Array.from({ length: workerCount }, worker));
      await persist(true);

      await finishTtsBatchJob(pool, job.id, {
        status: state.cancelRequested ? 'cancelled' : 'completed',
      });
    } catch (error) {
      await finishTtsBatchJob(pool, job.id, {
        status: 'failed',
        errorMessage: String(error?.message || error).slice(0, 2000),
      }).catch(() => {});
    } finally {
      if (active === state) active = null;
    }
  }

  async function start({ scope, ids, q, type, status, limit, createdBy }) {
    if (active) {
      return { conflict: true, job: await getCurrent() };
    }
    const row = await insertTtsBatchJob(pool, {
      id: createId(),
      scope,
      contentIds: scope === 'selected' ? ids : null,
      filterQ: scope === 'filter' ? q : '',
      filterType: scope === 'filter' ? type : '',
      filterStatus: scope === 'filter' ? status : '',
      limitCount: Number.isInteger(limit) && limit > 0 ? limit : null,
      createdBy,
    });
    void runJob(row);
    return { conflict: false, job: publicTtsBatchJob(row) };
  }

  async function getCurrent() {
    return publicTtsBatchJob(await findLatestTtsBatchJob(pool));
  }

  async function cancel(id) {
    if (active && active.id === id) {
      active.cancelRequested = true;
    }
    return publicTtsBatchJob(await requestTtsBatchJobCancel(pool, id));
  }

  return { start, getCurrent, cancel };
}
