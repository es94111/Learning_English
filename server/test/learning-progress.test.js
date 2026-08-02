import assert from 'node:assert/strict';
import test from 'node:test';

import { computeLearningSummary, getUserLearningSummary } from '../src/learning-progress.js';

const NOW = new Date('2026-08-02T12:00:00.000Z').getTime();

function samplePayload() {
  return {
    exportedAt: '2026-08-02T10:00:00.000Z',
    learning_items: [
      { id: 'w1', term: 'ubiquitous', translation: '無所不在的', item_type: 'word' },
      { id: 'w2', term: 'ephemeral', translation: '短暫的', item_type: 'word' },
      { id: 'w3', term: 'resilient', translation: '有韌性的', item_type: 'word' },
    ],
    review_states: [
      {
        item_id: 'w1', status: '學習中', difficulty: 6, stability: 0.4,
        due_at: '2026-08-01T00:00:00.000Z', last_reviewed_at: '2026-07-31T00:00:00.000Z',
        reason: '首次作答未獨立答對',
      },
      {
        item_id: 'w2', status: '複習', difficulty: 2, stability: 5,
        due_at: '2026-08-10T00:00:00.000Z', last_reviewed_at: '2026-07-30T00:00:00.000Z',
        reason: '獨立答對，依穩定度延長間隔',
      },
      {
        item_id: 'w3', status: '重學', difficulty: 8, stability: 0.15,
        due_at: '2026-07-25T00:00:00.000Z', last_reviewed_at: '2026-07-24T00:00:00.000Z',
        reason: '首次作答未獨立答對',
      },
    ],
    mistakes: [
      {
        item_id: 'w1', error_type: 'spelling', first_answer: 'ubiqutous', correct_answer: 'ubiquitous',
        count: 4, last_mistake_at: '2026-07-31T00:00:00.000Z', consecutive_correct: 0, is_active: 1,
      },
      {
        item_id: 'w3', error_type: 'meaning', first_answer: 'weak', correct_answer: 'resilient',
        count: 1, last_mistake_at: '2026-07-24T00:00:00.000Z', consecutive_correct: 0, is_active: 0,
      },
    ],
    review_logs: [
      {
        item_id: 'w1', exercise_type: 'spelling', independent_correct: 0, hint_count: 1,
        created_at: '2026-07-31T00:00:00.000Z', local_date: '2026-07-31',
      },
      {
        item_id: 'w2', exercise_type: 'fill', independent_correct: 1, hint_count: 0,
        created_at: '2026-07-30T00:00:00.000Z', local_date: '2026-07-30',
      },
      {
        item_id: 'w2', exercise_type: 'fill', independent_correct: 1, hint_count: 0,
        created_at: '2026-01-01T00:00:00.000Z', local_date: '2026-01-01',
      },
    ],
    wordbook: [{ item_id: 'w2', saved_at: '2026-07-01T00:00:00.000Z', note: '', tags: '[]' }],
  };
}

test('computeLearningSummary aggregates due items, active mistakes, and accuracy windows', () => {
  const summary = computeLearningSummary(samplePayload(), { now: NOW });

  assert.equal(summary.totals.learningItems, 3);
  assert.equal(summary.totals.reviewedItems, 3);
  assert.equal(summary.totals.dueNow, 2); // w1 and w3 are past due, w2 is not
  assert.deepEqual(summary.totals.byStatus, { 學習中: 1, 複習: 1, 重學: 1 });
  assert.equal(summary.totals.activeMistakes, 1); // only w1's mistake is_active
  assert.equal(summary.totals.wordbookCount, 1);

  // Due items are sorted soonest-first and only include past-due entries.
  assert.deepEqual(
    summary.dueItems.map((item) => item.itemId),
    ['w3', 'w1'],
  );
  assert.equal(summary.dueItems[0].term, 'resilient');

  // Only the active mistake surfaces, enriched with the term text.
  assert.equal(summary.topMistakes.length, 1);
  assert.equal(summary.topMistakes[0].term, 'ubiquitous');
  assert.equal(summary.topMistakes[0].count, 4);

  // last7Days excludes the 2026-01-01 log; overall includes it.
  assert.equal(summary.accuracy.last7Days.attempts, 2);
  assert.equal(summary.accuracy.overall.attempts, 3);
  assert.equal(summary.exerciseAccuracy.fill.correctRate, 1);
  assert.equal(summary.exerciseAccuracy.spelling.correctRate, 0);

  assert.equal(summary.dailyActivity.length, 14);
  assert.equal(summary.dailyActivity.at(-1).date, '2026-08-02');
});

test('computeLearningSummary handles an empty backup without throwing', () => {
  const summary = computeLearningSummary(
    { exportedAt: null, learning_items: [], review_states: [], mistakes: [], review_logs: [], wordbook: [] },
    { now: NOW },
  );
  assert.equal(summary.totals.learningItems, 0);
  assert.equal(summary.totals.dueNow, 0);
  assert.deepEqual(summary.dueItems, []);
  assert.deepEqual(summary.topMistakes, []);
});

test('getUserLearningSummary reports hasBackup=false when the account never synced', async () => {
  const pool = { async query() { return { rows: [] }; } };
  const result = await getUserLearningSummary(pool, 'user-without-backup');
  assert.equal(result.hasBackup, false);
  assert.match(result.message, /尚未.*同步/);
});

test('getUserLearningSummary wraps the summary with backup metadata', async () => {
  const pool = {
    async query(sql, values) {
      assert.match(sql, /FROM user_backups WHERE user_id/);
      assert.deepEqual(values, ['u1']);
      return {
        rows: [{ payload: samplePayload(), server_updated_at: '2026-08-02T11:00:00.000Z' }],
      };
    },
  };
  const result = await getUserLearningSummary(pool, 'u1', { now: NOW, dueLimit: 1 });
  assert.equal(result.hasBackup, true);
  assert.equal(result.lastSyncedAt, '2026-08-02T11:00:00.000Z');
  assert.equal(result.dueItems.length, 1);
});
