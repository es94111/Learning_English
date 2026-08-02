const DAY_MS = 24 * 60 * 60 * 1000;

function round2(value) {
  return Math.round(value * 100) / 100;
}

function describeItem(itemsById, itemId, extra) {
  const item = itemsById.get(itemId);
  return {
    itemId,
    term: item?.term ?? null,
    translation: item?.translation ?? null,
    itemType: item?.item_type ?? null,
    ...extra,
  };
}

function accuracyOverWindow(reviewLogs, sinceMs) {
  const logs = reviewLogs.filter((log) => new Date(log.created_at).getTime() >= sinceMs);
  const correct = logs.filter((log) => log.independent_correct === 1).length;
  return {
    attempts: logs.length,
    correctRate: logs.length ? round2(correct / logs.length) : null,
  };
}

function accuracyByExerciseType(reviewLogs) {
  const buckets = new Map();
  for (const log of reviewLogs) {
    const bucket = buckets.get(log.exercise_type) ?? { attempts: 0, correct: 0 };
    bucket.attempts += 1;
    if (log.independent_correct === 1) bucket.correct += 1;
    buckets.set(log.exercise_type, bucket);
  }
  return Object.fromEntries(
    [...buckets].map(([type, bucket]) => [
      type,
      { attempts: bucket.attempts, correctRate: bucket.attempts ? round2(bucket.correct / bucket.attempts) : null },
    ]),
  );
}

// review_logs.local_date is the *device's* local calendar date, not UTC, so
// bucketing against server-UTC dates below is only approximate near
// midnight in the user's timezone — acceptable for a summary meant to
// inform AI suggestions, not exact reporting.
function dailyActivity(reviewLogs, days, nowMs) {
  const counts = new Map();
  for (const log of reviewLogs) {
    counts.set(log.local_date, (counts.get(log.local_date) ?? 0) + 1);
  }
  const result = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const key = new Date(nowMs - i * DAY_MS).toISOString().slice(0, 10);
    result.push({ date: key, count: counts.get(key) ?? 0 });
  }
  return result;
}

export function computeLearningSummary(payload, { dueLimit = 20, mistakeLimit = 20, now = Date.now() } = {}) {
  const itemsById = new Map((payload.learning_items ?? []).map((item) => [item.id, item]));
  const reviewStates = payload.review_states ?? [];
  const mistakes = payload.mistakes ?? [];
  const reviewLogs = payload.review_logs ?? [];
  const wordbook = payload.wordbook ?? [];

  const byStatus = {};
  let dueNow = 0;
  for (const state of reviewStates) {
    byStatus[state.status] = (byStatus[state.status] ?? 0) + 1;
    if (new Date(state.due_at).getTime() <= now) dueNow += 1;
  }

  const dueItems = reviewStates
    .filter((state) => new Date(state.due_at).getTime() <= now)
    .sort((a, b) => new Date(a.due_at).getTime() - new Date(b.due_at).getTime())
    .slice(0, dueLimit)
    .map((state) =>
      describeItem(itemsById, state.item_id, {
        status: state.status,
        dueAt: state.due_at,
        difficulty: state.difficulty,
        stability: state.stability,
        reason: state.reason,
      }),
    );

  const activeMistakes = mistakes.filter((mistake) => mistake.is_active === 1);
  const topMistakes = [...activeMistakes]
    .sort((a, b) => b.count - a.count)
    .slice(0, mistakeLimit)
    .map((mistake) =>
      describeItem(itemsById, mistake.item_id, {
        errorType: mistake.error_type,
        count: mistake.count,
        consecutiveCorrect: mistake.consecutive_correct,
        lastMistakeAt: mistake.last_mistake_at,
      }),
    );

  return {
    exportedAt: payload.exportedAt ?? null,
    totals: {
      learningItems: itemsById.size,
      reviewedItems: reviewStates.length,
      dueNow,
      byStatus,
      activeMistakes: activeMistakes.length,
      wordbookCount: wordbook.length,
    },
    accuracy: {
      last7Days: accuracyOverWindow(reviewLogs, now - 7 * DAY_MS),
      last30Days: accuracyOverWindow(reviewLogs, now - 30 * DAY_MS),
      overall: accuracyOverWindow(reviewLogs, 0),
    },
    exerciseAccuracy: accuracyByExerciseType(reviewLogs),
    dailyActivity: dailyActivity(reviewLogs, 14, now),
    dueItems,
    topMistakes,
  };
}

export async function getUserLearningSummary(pool, userId, options = {}) {
  const result = await pool.query(
    `SELECT payload, server_updated_at FROM user_backups WHERE user_id = $1`,
    [userId],
  );
  const row = result.rows[0];
  if (!row) {
    return {
      hasBackup: false,
      message: '這個帳號尚未從 App 同步過學習紀錄，請先在 App 內完成一次同步。',
    };
  }
  return {
    hasBackup: true,
    lastSyncedAt: row.server_updated_at,
    ...computeLearningSummary(row.payload, options),
  };
}
