import assert from 'node:assert/strict';
import test from 'node:test';

import { buildBatchTtsTasks } from '../src/tts-batch-tasks.js';

test('builds tasks for english/example fields and dedupes sentence words globally', () => {
  const items = [
    {
      title: 'Apple',
      english: 'Apple',
      exampleSentence: 'I ate an apple today.',
      additionalExamples: [],
    },
    {
      title: 'Another apple',
      english: 'Another apple',
      exampleSentence: 'An apple a day.',
      additionalExamples: [{ text: 'The apple was red.' }],
    },
  ];

  const tasks = buildBatchTtsTasks(items);

  assert.deepEqual(
    tasks.filter((task) => task.field === '單字/英文內容').map((task) => task.text),
    ['Apple', 'Another apple'],
  );
  assert.deepEqual(
    tasks.filter((task) => task.field === '例句').map((task) => task.text),
    ['I ate an apple today.', 'An apple a day.'],
  );
  assert.deepEqual(
    tasks.filter((task) => task.field === '更多例句 1').map((task) => task.text),
    ['The apple was red.'],
  );

  // "apple" (lowercase) appears in all three sentences — the shared
  // word-extraction set must dedupe across the whole item list, not just per
  // item, so it should only produce one '例句單字' task for it.
  const sentenceWordTexts = tasks
    .filter((task) => task.field === '例句單字')
    .map((task) => task.text);
  assert.equal(sentenceWordTexts.filter((text) => text === 'apple').length, 1);
  assert.equal(sentenceWordTexts.length, 11);
  assert.ok(sentenceWordTexts.includes('red'));
});

test('skips empty fields and items without example sentences', () => {
  const items = [{ title: 'Blank', english: '  ', exampleSentence: '', additionalExamples: null }];
  assert.deepEqual(buildBatchTtsTasks(items), []);
});
