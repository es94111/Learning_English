import assert from 'node:assert/strict';
import test from 'node:test';

import { buildApp } from '../src/app.js';
import { normalizeSpeechText, sha256Hex } from '../src/audio-key.js';
import { FakeTtsProvider } from '../src/tts-provider.js';

function fixtures() {
  const calls = [];
  const pool = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
      return { rows: [], rowCount: 0 };
    },
  };
  const storage = {
    async ready() {},
  };
  const config = {
    logLevel: 'silent',
    trustProxy: false,
    corsOrigins: true,
    adminApiKey: 'a'.repeat(32),
    admin: {
      email: 'admin@example.com',
      password: 'local-test-admin-password',
    },
    tts: {
      provider: 'fake',
      defaultVoice: 'marin',
      maxTextLength: 2000,
      openai: {
        model: 'gpt-4o-mini-tts',
        voice: 'marin',
        instructions: 'Speak clearly.',
      },
    },
    s3: { deliveryMode: 'proxy' },
    turnstile: { secret: '' },
  };
  return { calls, pool, storage, config };
}

test('exposes liveness and readiness probes', async () => {
  const fixture = fixtures();
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const live = await app.inject({ method: 'GET', url: '/healthz' });
  const ready = await app.inject({ method: 'GET', url: '/readyz' });
  assert.equal(live.statusCode, 200);
  assert.deepEqual(live.json(), { status: 'ok' });
  assert.equal(ready.statusCode, 200);
  await app.close();
});

test('serves the public homepage, privacy policy, and admin login', async () => {
  const fixture = fixtures();
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  for (const url of ['/', '/privacy', '/admin']) {
    const response = await app.inject({ method: 'GET', url });
    assert.equal(response.statusCode, 200);
    assert.match(response.headers['content-type'], /text\/html/);
    if (url === '/') {
      assert.doesNotMatch(response.body, /\{\{PUBLIC_BASE_URL\}\}/);
      assert.match(response.body, /\/assets\/og\.png/);
    }
  }
  const socialImage = await app.inject({
    method: 'GET',
    url: '/assets/og.png',
  });
  assert.equal(socialImage.statusCode, 200);
  assert.equal(socialImage.headers['content-type'], 'image/png');
  await app.close();
});

test('serves each admin section under its own second-level path', async () => {
  const fixture = fixtures();
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  for (const url of [
    '/admin/overview',
    '/admin/learning_library',
    '/admin/people',
    '/admin/access_control',
  ]) {
    const response = await app.inject({ method: 'GET', url });
    assert.equal(response.statusCode, 200, `expected ${url} to serve the admin shell`);
    assert.match(response.headers['content-type'], /text\/html/);
  }
  await app.close();
});

test('allows the Turnstile script and challenge frame through the admin CSP', async () => {
  const fixture = fixtures();
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({ method: 'GET', url: '/admin' });
  const csp = response.headers['content-security-policy'];
  assert.match(csp, /script-src[^;]*https:\/\/challenges\.cloudflare\.com/);
  assert.match(csp, /frame-src[^;]*https:\/\/challenges\.cloudflare\.com/);
  await app.close();
});

test('logs the admin in with correct credentials when Turnstile is not configured', async () => {
  const fixture = fixtures();
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'POST',
    url: '/v1/admin/auth/login',
    payload: {
      email: fixture.config.admin.email,
      password: fixture.config.admin.password,
    },
  });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().admin.email, fixture.config.admin.email);
  await app.close();
});

test('rejects admin login when Turnstile verification fails', async () => {
  const fixture = fixtures();
  fixture.config.turnstile = { secret: 'test-secret' };
  let capturedRequest;
  const fetchImpl = async (url, options) => {
    capturedRequest = { url, options };
    return new Response(
      JSON.stringify({ success: false, 'error-codes': ['invalid-input-response'] }),
      { status: 200 },
    );
  };
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
    fetchImpl,
  });
  const response = await app.inject({
    method: 'POST',
    url: '/v1/admin/auth/login',
    payload: {
      email: fixture.config.admin.email,
      password: fixture.config.admin.password,
      'cf-turnstile-response': 'bogus-token',
    },
  });
  assert.equal(response.statusCode, 403);
  assert.equal(response.json().error, 'turnstile_failed');
  assert.equal(
    capturedRequest.url,
    'https://challenges.cloudflare.com/turnstile/v0/siteverify',
  );
  assert.ok(
    !fixture.calls.some((call) => call.sql.includes('INSERT INTO admin_sessions')),
    'expected no admin session to be created when Turnstile verification fails',
  );
  await app.close();
});

test('logs the admin in once Turnstile verification succeeds', async () => {
  const fixture = fixtures();
  fixture.config.turnstile = { secret: 'test-secret' };
  const fetchImpl = async () =>
    new Response(JSON.stringify({ success: true }), { status: 200 });
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
    fetchImpl,
  });
  const response = await app.inject({
    method: 'POST',
    url: '/v1/admin/auth/login',
    payload: {
      email: fixture.config.admin.email,
      password: fixture.config.admin.password,
      'cf-turnstile-response': 'real-token',
    },
  });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().admin.email, fixture.config.admin.email);
  await app.close();
});

test('blocks synthesis without the server-side admin key', async () => {
  const fixture = fixtures();
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'POST',
    url: '/v1/admin/audio/synthesize',
    payload: { text: 'Hello.' },
  });
  assert.equal(response.statusCode, 401);
  assert.equal(response.json().error, 'unauthorized');
  await app.close();
});

test('accepts a speed override on synthesis and persists it on the audio asset', async () => {
  const fixture = fixtures();
  let insertedValues;
  fixture.pool.query = async (sql, values) => {
    fixture.calls.push({ sql, values });
    if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
    if (sql.includes('INSERT INTO audio_assets')) {
      insertedValues = values;
      return { rows: [{ id: values[0], status: 'generating' }] };
    }
    if (sql.includes('UPDATE audio_assets')) {
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('FROM audio_assets') && sql.includes('WHERE id = $1')) {
      return {
        rows: [{
          id: insertedValues[0],
          text_value: 'Hello.',
          provider: 'fake',
          model: '',
          voice: '',
          speed: insertedValues[7],
          object_key: insertedValues[8],
          mime_type: insertedValues[9],
          byte_size: 3,
          sha256: 'abc',
          status: 'ready',
          created_at: new Date().toISOString(),
        }],
      };
    }
    return { rows: [], rowCount: 0 };
  };
  fixture.storage.put = async () => {};
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'POST',
    url: '/v1/admin/audio/synthesize',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
    payload: { text: 'Hello.', speed: 1.3 },
  });
  assert.equal(response.statusCode, 201);
  assert.equal(response.json().speed, 1.3);
  assert.equal(insertedValues[7], 1.3);
  await app.close();
});

test('blocks audio deletion without the server-side admin key', async () => {
  const fixture = fixtures();
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'DELETE',
    url: `/v1/admin/audio?${new URLSearchParams({ text: 'Hello.' })}`,
  });
  assert.equal(response.statusCode, 401);
  assert.equal(response.json().error, 'unauthorized');
  await app.close();
});

test('reports 404 when deleting audio for text with no ready asset', async () => {
  const fixture = fixtures();
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'DELETE',
    url: `/v1/admin/audio?${new URLSearchParams({ text: 'Hello.' })}`,
    headers: { 'x-admin-key': fixture.config.adminApiKey },
  });
  assert.equal(response.statusCode, 404);
  assert.equal(response.json().error, 'audio_not_found');
  await app.close();
});

test('deletes every audio_assets row for the text and removes the underlying objects from storage', async () => {
  const fixture = fixtures();
  const textHash = sha256Hex(normalizeSpeechText('Hello.'));
  const rows = [
    { id: 'asset-1', object_key: 'audio/openai/he/asset-1.mp3' },
    { id: 'asset-2', object_key: 'audio/kokoro/he/asset-2.mp3' },
  ];
  fixture.pool.query = async (sql, values) => {
    fixture.calls.push({ sql, values });
    if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
    if (sql.includes('DELETE FROM audio_assets')) {
      assert.equal(values[0], textHash);
      return { rows };
    }
    return { rows: [], rowCount: 0 };
  };
  const deletedKeys = [];
  fixture.storage.delete = async (key) => {
    deletedKeys.push(key);
  };
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'DELETE',
    url: `/v1/admin/audio?${new URLSearchParams({ text: 'Hello.' })}`,
    headers: { 'x-admin-key': fixture.config.adminApiKey },
  });
  assert.equal(response.statusCode, 204);
  assert.deepEqual(new Set(deletedKeys), new Set(rows.map((row) => row.object_key)));
  await app.close();
});

test('exempts admin requests from the global rate limit', async () => {
  const fixture = fixtures();
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  // 超過全域限流上限（120/分）也不會回 429
  for (let i = 0; i < 130; i += 1) {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/dictionary/search?q=hello',
      headers: { 'x-admin-key': fixture.config.adminApiKey },
    });
    assert.equal(res.statusCode, 200, `admin request #${i} got ${res.statusCode}`);
  }
  // 同一個 IP 在未登入情境下仍受限流
  let hit429 = false;
  for (let i = 0; i < 130; i += 1) {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/dictionary/search?q=hello',
    });
    if (res.statusCode === 429) {
      hit429 = true;
      break;
    }
  }
  assert.ok(hit429, 'non-admin requests should still be rate limited');
  await app.close();
});

test('rejects bulk content import when the payload is not an array', async () => {
  const fixture = fixtures();
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'POST',
    url: '/v1/admin/content/import',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
    payload: { title: 'neighbor' },
  });
  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error, 'invalid_import');
  await app.close();
});

test('imports content items in bulk, skipping duplicates and reporting invalid rows', async () => {
  const fixture = fixtures();
  fixture.pool.query = async (sql, values) => {
    fixture.calls.push({ sql, values });
    if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
    if (sql.includes('content_type = ANY')) {
      return {
        rows: [{ id: 'existing-neighbor', content_type: 'word', title: 'neighbor' }],
      };
    }
    return { rows: [{ id: 'new-id' }], rowCount: 1 };
  };
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'POST',
    url: '/v1/admin/content/import',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
    payload: [
      { contentType: 'word', title: 'neighbor', english: 'neighbor' },
      { contentType: 'word', title: 'relative', english: 'relative' },
      { contentType: 'word', title: '', english: '' },
    ],
  });
  assert.equal(response.statusCode, 201);
  const body = response.json();
  assert.equal(body.mode, 'insert');
  assert.equal(body.created, 1);
  assert.equal(body.updated, 0);
  assert.equal(body.skipped, 1);
  assert.deepEqual(body.skippedTitles, ['neighbor']);
  assert.equal(body.errors.length, 1);
  await app.close();
});

test('upserts matching content during import instead of skipping duplicates', async () => {
  const fixture = fixtures();
  fixture.pool.query = async (sql, values) => {
    fixture.calls.push({ sql, values });
    if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
    if (sql.includes('content_type = ANY')) {
      return {
        rows: [{ id: 'existing-1', content_type: 'word', title: 'neighbor' }],
      };
    }
    if (sql.includes('UPDATE content_items')) {
      return { rows: [{ id: 'existing-1' }], rowCount: 1 };
    }
    return { rows: [{ id: 'new-1' }], rowCount: 1 };
  };
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'POST',
    url: '/v1/admin/content/import?mode=upsert',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
    payload: [
      { contentType: 'word', title: 'neighbor', english: 'neighbor updated' },
      { contentType: 'word', title: 'relative', english: 'relative' },
    ],
  });
  assert.equal(response.statusCode, 201);
  const body = response.json();
  assert.equal(body.mode, 'upsert');
  assert.equal(body.created, 1);
  assert.equal(body.updated, 1);
  assert.equal(body.skipped, 0);
  const updateCall = fixture.calls.find((call) =>
    call.sql.includes('UPDATE content_items'),
  );
  assert.ok(updateCall, 'expected an UPDATE query for the matching item');
  assert.equal(updateCall.values[0], 'existing-1');
  await app.close();
});

test('imports more than 500 content items without rejecting the batch', async () => {
  const fixture = fixtures();
  fixture.pool.query = async (sql, values) => {
    fixture.calls.push({ sql, values });
    if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
    if (sql.includes('content_type = ANY')) return { rows: [] };
    return { rows: [{ id: 'x' }], rowCount: 1 };
  };
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const payload = Array.from({ length: 501 }, (_, i) => ({
    contentType: 'word',
    title: `word-${i}`,
    english: `word-${i}`,
  }));
  const response = await app.inject({
    method: 'POST',
    url: '/v1/admin/content/import',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
    payload,
  });
  assert.equal(response.statusCode, 201);
  assert.equal(response.json().created, 501);
  await app.close();
});

test('returns paginated content list with page metadata', async () => {
  const fixture = fixtures();
  fixture.pool.query = async (sql, values) => {
    fixture.calls.push({ sql, values });
    if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
    if (sql.includes('count(*)')) {
      return { rows: [{ total: 123 }] };
    }
    return {
      rows: [{ id: 'a', content_type: 'word', title: 'apple', status: 'published' }],
      rowCount: 1,
    };
  };
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'GET',
    url: '/v1/admin/content?page=3&pageSize=50',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
  });
  assert.equal(response.statusCode, 200);
  const body = response.json();
  assert.equal(body.total, 123);
  assert.equal(body.totalPages, 3);
  assert.equal(body.page, 3);
  assert.equal(body.pageSize, 50);
  assert.equal(body.items.length, 1);
  const listQuery = fixture.calls.find((call) =>
    call.sql.includes('LIMIT $5 OFFSET $6'),
  );
  assert.ok(listQuery, 'content list query uses LIMIT/OFFSET');
  assert.deepEqual(listQuery.values.slice(-2), [50, 100]);
  await app.close();
});

test('filters the content list by TTS audio status', async () => {
  const fixture = fixtures();
  fixture.pool.query = async (sql, values) => {
    fixture.calls.push({ sql, values });
    if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
    if (sql.includes('count(*)')) {
      return { rows: [{ total: 1 }] };
    }
    return {
      rows: [
        {
          id: 'a',
          content_type: 'word',
          title: 'apple',
          status: 'published',
          english_audio_provider: 'openai',
          english_audio_voice: 'marin',
          english_audio_model: 'gpt-4o-mini-tts',
        },
      ],
      rowCount: 1,
    };
  };
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'GET',
    url: '/v1/admin/content?audio=ready',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
  });
  assert.equal(response.statusCode, 200);
  const [item] = response.json().items;
  assert.deepEqual(item.englishAudio, {
    provider: 'openai',
    voice: 'marin',
    model: 'gpt-4o-mini-tts',
  });
  assert.equal(item.exampleAudio, null);
  const listQuery = fixture.calls.find((call) =>
    call.sql.includes('LIMIT $5 OFFSET $6'),
  );
  assert.deepEqual(listQuery.values.slice(0, 4), ['', '', '', 'ready']);
  await app.close();
});

test('sanitizes additionalExamples when creating content, dropping blank text', async () => {
  const fixture = fixtures();
  fixture.pool.query = async (sql, values) => {
    fixture.calls.push({ sql, values });
    if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
    if (sql.includes('INSERT INTO content_items')) {
      return {
        rows: [{ id: 'new-id', additional_examples: JSON.parse(values[10]) }],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  };
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'POST',
    url: '/v1/admin/content',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
    payload: {
      contentType: 'word',
      title: 'give up',
      english: 'give up',
      additionalExamples: [
        { text: 'She refused to give up.', translation: '她拒絕放棄。' },
        { text: '   ' },
        { text: 'Never give up on your dreams.' },
      ],
    },
  });
  assert.equal(response.statusCode, 201);
  const expected = [
    { text: 'She refused to give up.', translation: '她拒絕放棄。' },
    { text: 'Never give up on your dreams.', translation: '' },
  ];
  const insertCall = fixture.calls.find((call) =>
    call.sql.includes('INSERT INTO content_items'),
  );
  assert.deepEqual(JSON.parse(insertCall.values[10]), expected);
  assert.deepEqual(response.json().item.additionalExamples, expected);
  await app.close();
});

test('caps additionalExamples at 20 entries when creating content', async () => {
  const fixture = fixtures();
  fixture.pool.query = async (sql, values) => {
    fixture.calls.push({ sql, values });
    if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
    if (sql.includes('INSERT INTO content_items')) {
      return { rows: [{ id: 'new-id' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  };
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const additionalExamples = Array.from({ length: 25 }, (_, i) => ({
    text: `Example sentence number ${i}.`,
  }));
  const response = await app.inject({
    method: 'POST',
    url: '/v1/admin/content',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
    payload: { contentType: 'word', title: 'many', english: 'many', additionalExamples },
  });
  assert.equal(response.statusCode, 201);
  const insertCall = fixture.calls.find((call) =>
    call.sql.includes('INSERT INTO content_items'),
  );
  assert.equal(JSON.parse(insertCall.values[10]).length, 20);
  await app.close();
});

test('updates additionalExamples through PUT /v1/admin/content/:id', async () => {
  const fixture = fixtures();
  fixture.pool.query = async (sql, values) => {
    fixture.calls.push({ sql, values });
    if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
    if (sql.includes('UPDATE content_items')) {
      return {
        rows: [{ id: 'existing-id', additional_examples: JSON.parse(values[10]) }],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  };
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'PUT',
    url: '/v1/admin/content/existing-id',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
    payload: {
      contentType: 'word',
      title: 'give up',
      english: 'give up',
      additionalExamples: [{ text: 'Updated example.', translation: '更新例句。' }],
    },
  });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json().item.additionalExamples, [
    { text: 'Updated example.', translation: '更新例句。' },
  ]);
  const updateCall = fixture.calls.find((call) =>
    call.sql.includes('UPDATE content_items'),
  );
  assert.match(updateCall.sql, /additional_examples=\$11::jsonb/);
  await app.close();
});

test('serves a downloadable content import example that the current schema accepts', async () => {
  const fixture = fixtures();
  fixture.pool.query = async (sql, values) => {
    fixture.calls.push({ sql, values });
    if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
    if (sql.includes('content_type = ANY')) return { rows: [] };
    if (sql.includes('INSERT INTO content_items')) {
      return { rows: [{ id: 'x' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  };
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });

  const download = await app.inject({
    method: 'GET',
    url: '/assets/content-import-example.json',
  });
  assert.equal(download.statusCode, 200);
  assert.match(download.headers['content-type'], /application\/json/);
  assert.match(download.headers['content-disposition'], /attachment/);
  const example = download.json();
  assert.ok(Array.isArray(example.items) && example.items.length > 0);

  const importResponse = await app.inject({
    method: 'POST',
    url: '/v1/admin/content/import',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
    payload: example,
  });
  assert.equal(importResponse.statusCode, 201);
  const body = importResponse.json();
  assert.equal(body.created, example.items.length);
  assert.equal(body.errors.length, 0);
  await app.close();
});

test('exports content matching current filters in an import-compatible shape', async () => {
  const fixture = fixtures();
  fixture.pool.query = async (sql, values) => {
    fixture.calls.push({ sql, values });
    if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
    if (sql.includes('ORDER BY content_type, title')) {
      return {
        rows: [
          {
            id: 'a',
            content_type: 'word',
            title: 'improve',
            english: 'improve',
            chinese: '改善',
            part_of_speech: 'v.',
            definition: 'to become better',
            explanation: '',
            example_sentence: '',
            example_translation: '',
            additional_examples: [],
            difficulty: 'A2-B1',
            tags: ['學習'],
            source_name: 'RecallLoop editorial',
            source_url: '',
            source_record_id: '',
            license_id: 'Original',
            attribution: 'RecallLoop',
            status: 'draft',
            created_at: '2026-01-01T00:00:00.000Z',
            updated_at: '2026-01-01T00:00:00.000Z',
          },
        ],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  };
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'GET',
    url: '/v1/admin/content/export?type=word',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
  });
  assert.equal(response.statusCode, 200);
  const body = response.json();
  assert.equal(body.items.length, 1);
  const [item] = body.items;
  assert.equal(item.contentType, 'word');
  assert.equal(item.title, 'improve');
  assert.ok(!('id' in item), 'exported items should not carry a database id');
  assert.ok(!('createdAt' in item) && !('updatedAt' in item));
  await app.close();
});

test('rejects batch content status update without selected ids', async () => {
  const fixture = fixtures();
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'PATCH',
    url: '/v1/admin/content/status',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
    payload: { ids: [], status: 'published' },
  });
  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error, 'invalid_ids');
  await app.close();
});

test('rejects batch content status update with an invalid status', async () => {
  const fixture = fixtures();
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'PATCH',
    url: '/v1/admin/content/status',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
    payload: { ids: ['a'], status: 'deleted' },
  });
  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error, 'invalid_status');
  await app.close();
});

test('batch updates content status for the selected ids', async () => {
  const fixture = fixtures();
  fixture.pool.query = async (sql, values) => {
    fixture.calls.push({ sql, values });
    if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
    if (sql.includes('UPDATE content_items')) {
      return { rows: [{ id: 'a' }, { id: 'b' }], rowCount: 2 };
    }
    return { rows: [], rowCount: 0 };
  };
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'PATCH',
    url: '/v1/admin/content/status',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
    payload: { ids: ['a', 'b', 'a'], status: 'archived' },
  });
  assert.equal(response.statusCode, 200);
  const body = response.json();
  assert.equal(body.updated, 2);
  assert.deepEqual(body.ids, ['a', 'b']);
  const query = fixture.calls.find((call) => call.sql.includes('UPDATE content_items'));
  assert.deepEqual(query.values, ['archived', ['a', 'b']]);
  await app.close();
});

test('rejects bulk content status update with an invalid status', async () => {
  const fixture = fixtures();
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'PATCH',
    url: '/v1/admin/content/status/all',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
    payload: { status: 'deleted' },
  });
  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error, 'invalid_status');
  await app.close();
});

test('bulk updates content status for the current filters', async () => {
  const fixture = fixtures();
  fixture.pool.query = async (sql, values) => {
    fixture.calls.push({ sql, values });
    if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
    if (sql.includes('UPDATE content_items')) {
      return { rows: [{ id: 'a' }, { id: 'b' }], rowCount: 2 };
    }
    return { rows: [], rowCount: 0 };
  };
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'PATCH',
    url: '/v1/admin/content/status/all',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
    payload: {
      q: 'make',
      type: 'word',
      status_filter: 'draft',
      status: 'published',
    },
  });
  assert.equal(response.statusCode, 200);
  const body = response.json();
  assert.equal(body.updated, 2);
  assert.deepEqual(body.ids, ['a', 'b']);
  const query = fixture.calls.find((call) => call.sql.includes('UPDATE content_items'));
  assert.deepEqual(query.values, ['%make%', 'word', 'draft', 'published']);
  await app.close();
});

test('batch suspending users also revokes their sessions', async () => {
  const fixture = fixtures();
  fixture.pool.query = async (sql, values) => {
    fixture.calls.push({ sql, values });
    if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
    if (sql.includes('UPDATE users')) {
      return { rows: [{ id: 'u1' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  };
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'PATCH',
    url: '/v1/admin/users/status',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
    payload: { ids: ['u1'], status: 'suspended' },
  });
  assert.equal(response.statusCode, 200);
  const body = response.json();
  assert.equal(body.updated, 1);
  assert.deepEqual(body.ids, ['u1']);
  const revoke = fixture.calls.find((call) =>
    call.sql.includes('DELETE FROM user_sessions'),
  );
  assert.ok(revoke, 'expected sessions to be revoked for suspended users');
  assert.deepEqual(revoke.values, [['u1']]);
  await app.close();
});

test('exposes the active TTS provider and voice for the app to sync against', async () => {
  const fixture = fixtures();
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'GET',
    url: '/v1/audio/voice',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
  });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { provider: 'fake', voice: 'marin' });
  await app.close();
});

test('uses a parameterized prefix query for dictionary search', async () => {
  const fixture = fixtures();
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'GET',
    url: '/v1/dictionary/search?q=learn&pos=v&limit=5',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
  });
  assert.equal(response.statusCode, 200);
  const query = fixture.calls.at(-1);
  assert.deepEqual(query.values, ['learn%', 'v', 5]);
  assert.match(query.sql, /lemma ILIKE \$1/);
  await app.close();
});

test('requires login for the previously public content and audio endpoints', async () => {
  const fixture = fixtures();
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const targets = [
    { method: 'GET', url: '/v1/sources' },
    { method: 'GET', url: '/v1/dictionary/search?q=learn' },
    { method: 'GET', url: '/v1/dictionary/some-id' },
    { method: 'GET', url: '/v1/audio/voice' },
    { method: 'GET', url: '/v1/audio/resolve?text=hello' },
    { method: 'POST', url: '/v1/audio/resolve-batch', payload: { texts: ['hello'] } },
    { method: 'GET', url: '/v1/audio/some-id' },
    { method: 'GET', url: '/v1/audio/some-id/file' },
    { method: 'GET', url: '/v1/content' },
  ];
  for (const target of targets) {
    const response = await app.inject(target);
    assert.equal(response.statusCode, 401, `${target.url} should require login`);
    assert.equal(response.json().error, 'unauthorized');
  }
  await app.close();
});

test('allows a logged-in app user to reach the gated content endpoints', async () => {
  const fixture = fixtures();
  fixture.pool.query = async (sql, values) => {
    fixture.calls.push({ sql, values });
    if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
    if (sql.includes('FROM user_sessions')) {
      return {
        rows: [
          {
            id: 'user-1',
            email: 'reader@example.com',
            display_name: 'Reader',
            status: 'active',
            created_at: new Date().toISOString(),
            last_login_at: null,
            session_id: 'session-1',
          },
        ],
      };
    }
    return { rows: [], rowCount: 0 };
  };
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'GET',
    url: '/v1/audio/voice',
    headers: { authorization: 'Bearer a-valid-user-token' },
  });
  assert.equal(response.statusCode, 200);
  await app.close();
});

test('still allows the admin session to preview audio while editing content', async () => {
  const fixture = fixtures();
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'GET',
    url: '/v1/audio/resolve?text=hello',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
  });
  assert.equal(response.statusCode, 404);
  assert.equal(response.json().error, 'audio_not_found');
  await app.close();
});

test('rejects an empty or oversized texts array on the batch audio resolver', async () => {
  const fixture = fixtures();
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const headers = { 'x-admin-key': fixture.config.adminApiKey };

  const empty = await app.inject({
    method: 'POST',
    url: '/v1/audio/resolve-batch',
    headers,
    payload: { texts: [] },
  });
  assert.equal(empty.statusCode, 400);
  assert.equal(empty.json().error, 'invalid_texts');

  const oversized = await app.inject({
    method: 'POST',
    url: '/v1/audio/resolve-batch',
    headers,
    payload: { texts: Array.from({ length: 501 }, (_, i) => `word ${i}`) },
  });
  assert.equal(oversized.statusCode, 400);
  assert.equal(oversized.json().error, 'invalid_texts');
  await app.close();
});

test('reports every text as missing when none have ready audio yet', async () => {
  const fixture = fixtures();
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'POST',
    url: '/v1/audio/resolve-batch',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
    payload: { texts: ['Hello.', 'Goodbye.', 'Hello.', '  '] },
  });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(new Set(response.json().missing), new Set(['Hello.', 'Goodbye.']));
  await app.close();
});

test('excludes texts that already have ready audio from the batch resolver result', async () => {
  const fixture = fixtures();
  const readyHash = sha256Hex(normalizeSpeechText('Hello.'));
  fixture.pool.query = async (sql, values) => {
    fixture.calls.push({ sql, values });
    if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
    if (sql.includes('FROM audio_assets') && sql.includes('text_hash = ANY')) {
      assert.deepEqual(new Set(values[0]), new Set([readyHash, sha256Hex(normalizeSpeechText('Goodbye.'))]));
      return { rows: [{ text_hash: readyHash }] };
    }
    return { rows: [], rowCount: 0 };
  };
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'POST',
    url: '/v1/audio/resolve-batch',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
    payload: { texts: ['Hello.', 'Goodbye.'] },
  });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json().missing, ['Goodbye.']);
  await app.close();
});

test('blocks batch TTS job endpoints without admin auth', async () => {
  const fixture = fixtures();
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const create = await app.inject({
    method: 'POST',
    url: '/v1/admin/audio/batch-jobs',
    payload: { scope: 'filter' },
  });
  assert.equal(create.statusCode, 401);
  const current = await app.inject({
    method: 'GET',
    url: '/v1/admin/audio/batch-jobs/current',
  });
  assert.equal(current.statusCode, 401);
  const cancel = await app.inject({
    method: 'POST',
    url: '/v1/admin/audio/batch-jobs/some-id/cancel',
  });
  assert.equal(cancel.statusCode, 401);
  await app.close();
});

test('rejects creating a selected-scope batch TTS job without ids', async () => {
  const fixture = fixtures();
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'POST',
    url: '/v1/admin/audio/batch-jobs',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
    payload: { scope: 'selected', ids: [] },
  });
  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error, 'invalid_ids');
  await app.close();
});

test('reports 404 when cancelling an unknown batch TTS job', async () => {
  const fixture = fixtures();
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });
  const response = await app.inject({
    method: 'POST',
    url: '/v1/admin/audio/batch-jobs/does-not-exist/cancel',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
  });
  assert.equal(response.statusCode, 404);
  await app.close();
});

test('creates a batch TTS job that runs in the background and shows up as the current job', async () => {
  const fixture = fixtures();
  const jobs = new Map();
  fixture.pool.query = async (sql, values) => {
    fixture.calls.push({ sql, values });
    if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
    if (sql.includes('INSERT INTO tts_batch_jobs')) {
      const [id, scope, contentIds, filterQ, filterType, filterStatus, createdBy] = values;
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
        cancel_requested: false,
        error_message: null,
        created_by: createdBy,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        finished_at: null,
      };
      jobs.set(id, row);
      // 回傳獨立的複本，不要回傳 jobs Map 裡那個會被之後的 UPDATE 原地修改的
      // 物件參考，行為才會貼近真正的 pg driver（每次查詢都是獨立的一份資料）。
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
      return { rows: [{ ...row }] };
    }
    if (sql.includes('error_message = $3')) {
      const [id, status, errorMessage] = values;
      const row = jobs.get(id);
      if (!row) return { rows: [] };
      row.status = status;
      row.error_message = errorMessage;
      row.finished_at = new Date().toISOString();
      return { rows: [{ ...row }] };
    }
    if (sql.includes('ORDER BY created_at DESC LIMIT 1')) {
      const rows = [...jobs.values()].sort(
        (a, b) => new Date(b.created_at) - new Date(a.created_at),
      );
      return { rows: rows.length ? [{ ...rows[0] }] : [] };
    }
    if (sql.includes('FROM content_items')) return { rows: [] };
    return { rows: [], rowCount: 0 };
  };
  const app = await buildApp({
    ...fixture,
    ttsProvider: new FakeTtsProvider(),
  });

  const create = await app.inject({
    method: 'POST',
    url: '/v1/admin/audio/batch-jobs',
    headers: { 'x-admin-key': fixture.config.adminApiKey },
    payload: { scope: 'filter', q: '', type: '', status: '' },
  });
  assert.equal(create.statusCode, 202);
  assert.equal(create.json().job.status, 'queued');
  assert.equal(create.json().job.scope, 'filter');

  // job 在收到回應後繼續於同一行程內背景執行（見 tts-batch-job.js）；這裡沒有符合
  // 條件的內容,應該很快就跑到 completed,輪詢幾次直到看到終態。
  let current;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const response = await app.inject({
      method: 'GET',
      url: '/v1/admin/audio/batch-jobs/current',
      headers: { 'x-admin-key': fixture.config.adminApiKey },
    });
    current = response.json().job;
    if (current && !['queued', 'scanning', 'running'].includes(current.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(current.id, create.json().job.id);
  assert.equal(current.status, 'completed');
  assert.equal(current.totalCount, 0);
  await app.close();
});
