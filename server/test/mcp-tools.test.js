import assert from 'node:assert/strict';
import test from 'node:test';

import { registerAdminTools, registerProgressTools, registerReadTools } from '../src/mcp/tools.js';

function createFakeServer() {
  const tools = new Map();
  return {
    registerTool(name, config, handler) {
      tools.set(name, { config, handler });
    },
    tools,
  };
}

function createFakePool(handler) {
  const calls = [];
  return {
    calls,
    async query(sql, values) {
      calls.push({ sql, values });
      return handler(sql, values);
    },
  };
}

test('registers exactly the expected read and admin tool names', () => {
  const readServer = createFakeServer();
  registerReadTools(readServer, {});
  assert.deepEqual(
    [...readServer.tools.keys()].sort(),
    ['get_dictionary_entry', 'get_sources', 'list_content', 'search_dictionary'],
  );

  const adminServer = createFakeServer();
  registerAdminTools(adminServer, {});
  assert.deepEqual(
    [...adminServer.tools.keys()].sort(),
    [
      'admin_create_content',
      'admin_dashboard',
      'admin_delete_content',
      'admin_export_content',
      'admin_import_content',
      'admin_list_content',
      'admin_list_users',
      'admin_set_content_status',
      'admin_set_user_status',
      'admin_update_content',
    ],
  );
});

test('search_dictionary queries with normalized args and returns JSON content', async () => {
  const server = createFakeServer();
  const pool = createFakePool((sql) => {
    if (sql.includes('FROM dictionary_entries')) {
      return { rows: [{ id: 'x', lemma: 'run' }], rowCount: 1 };
    }
    return { rows: [] };
  });
  registerReadTools(server, pool);
  const { handler } = server.tools.get('search_dictionary');
  const result = await handler({ q: 'run', pos: 'v', limit: 5 });
  assert.equal(result.isError, undefined);
  const payload = JSON.parse(result.content[0].text);
  assert.equal(payload.count, 1);
  assert.deepEqual(pool.calls.at(-1).values, ['run%', 'v', 5]);
});

test('get_dictionary_entry returns an error result for a missing id', async () => {
  const server = createFakeServer();
  const pool = createFakePool(() => ({ rows: [] }));
  registerReadTools(server, pool);
  const { handler } = server.tools.get('get_dictionary_entry');
  const result = await handler({ id: 'missing' });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /找不到字典條目/);
});

test('list_content only returns published items', async () => {
  const server = createFakeServer();
  const pool = createFakePool((sql) => {
    if (sql.includes("status = 'published'")) {
      return {
        rows: [{ id: 'a', content_type: 'word', title: 'apple', status: 'published' }],
        rowCount: 1,
      };
    }
    return { rows: [] };
  });
  registerReadTools(server, pool);
  const { handler } = server.tools.get('list_content');
  const result = await handler({ type: 'word' });
  const payload = JSON.parse(result.content[0].text);
  assert.equal(payload.items.length, 1);
  assert.equal(payload.items[0].title, 'apple');
});

test('get_sources returns the static source list', async () => {
  const server = createFakeServer();
  registerReadTools(server, {});
  const { handler } = server.tools.get('get_sources');
  const result = await handler({});
  const payload = JSON.parse(result.content[0].text);
  assert.ok(payload.sources.some((source) => source.name === 'Open English WordNet'));
});

test('admin_create_content rejects invalid input without touching the database', async () => {
  const server = createFakeServer();
  const pool = createFakePool(() => ({ rows: [], rowCount: 0 }));
  registerAdminTools(server, pool);
  const { handler } = server.tools.get('admin_create_content');
  const result = await handler({ contentType: 'word', title: '', english: '' });
  assert.equal(result.isError, true);
  assert.equal(pool.calls.length, 0);
});

test('admin_create_content inserts valid content and returns the created item', async () => {
  const server = createFakeServer();
  const pool = createFakePool((sql) => {
    if (sql.includes('INSERT INTO content_items')) {
      return {
        rows: [{
          id: 'new-id', content_type: 'word', title: 'neighbor', english: 'neighbor',
          status: 'draft', tags: [], additional_examples: [],
        }],
        rowCount: 1,
      };
    }
    return { rows: [] };
  });
  registerAdminTools(server, pool);
  const { handler } = server.tools.get('admin_create_content');
  const result = await handler({ contentType: 'word', title: 'neighbor', english: 'neighbor' });
  const payload = JSON.parse(result.content[0].text);
  assert.equal(payload.item.id, 'new-id');
});

test('admin_update_content passes additionalExamples through instead of stripping them', async () => {
  const server = createFakeServer();
  const pool = createFakePool(() => ({
    rows: [{ id: 'w1', content_type: 'word', title: 'request', english: 'request', tags: [] }],
    rowCount: 1,
  }));
  registerAdminTools(server, pool);
  const { handler } = server.tools.get('admin_update_content');
  const result = await handler({
    id: 'w1',
    contentType: 'word',
    title: 'request',
    english: 'request',
    additionalExamples: [{ text: 'We filed a request.', translation: '我們提出了一項請求。' }],
  });
  assert.equal(result.isError, undefined);
  const updateCall = pool.calls.find((call) => call.sql.includes('UPDATE content_items'));
  assert.equal(
    updateCall.values[10],
    JSON.stringify([{ text: 'We filed a request.', translation: '我們提出了一項請求。' }]),
  );
});

test('admin_export_content strips id/createdAt/updatedAt so items round-trip through admin_import_content', async () => {
  const server = createFakeServer();
  const pool = createFakePool((sql) => {
    if (sql.includes('FROM content_items')) {
      return {
        rows: [{
          id: 'w1', content_type: 'word', title: 'improve', english: 'improve',
          additional_examples: [{ text: 'x', translation: 'y' }],
          tags: [], status: 'published',
          created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z',
        }],
        rowCount: 1,
      };
    }
    return { rows: [] };
  });
  registerAdminTools(server, pool);
  const { handler } = server.tools.get('admin_export_content');
  const result = await handler({ type: 'word' });
  const payload = JSON.parse(result.content[0].text);
  assert.equal(payload.items.length, 1);
  assert.ok(!('id' in payload.items[0]));
  assert.ok(!('createdAt' in payload.items[0]) && !('updatedAt' in payload.items[0]));
  assert.deepEqual(payload.items[0].additionalExamples, [{ text: 'x', translation: 'y' }]);
});

test('admin_import_content upserts a matching item and creates a new one', async () => {
  const server = createFakeServer();
  const pool = createFakePool((sql) => {
    if (sql.includes('content_type = ANY')) {
      return { rows: [{ id: 'existing-1', content_type: 'word', title: 'neighbor' }] };
    }
    if (sql.includes('UPDATE content_items')) return { rows: [{ id: 'existing-1' }], rowCount: 1 };
    return { rows: [{ id: 'new-1' }], rowCount: 1 };
  });
  registerAdminTools(server, pool);
  const { handler } = server.tools.get('admin_import_content');
  const result = await handler({
    mode: 'upsert',
    items: [
      { contentType: 'word', title: 'neighbor', english: 'neighbor updated' },
      { contentType: 'word', title: 'relative', english: 'relative' },
    ],
  });
  const payload = JSON.parse(result.content[0].text);
  assert.equal(payload.created, 1);
  assert.equal(payload.updated, 1);
});

test('admin_delete_content reports an error for a missing id', async () => {
  const server = createFakeServer();
  const pool = createFakePool(() => ({ rows: [], rowCount: 0 }));
  registerAdminTools(server, pool);
  const { handler } = server.tools.get('admin_delete_content');
  const result = await handler({ id: 'missing' });
  assert.equal(result.isError, true);
});

test('admin_set_content_status rejects an empty ids array (defense in depth beyond the zod schema)', async () => {
  const server = createFakeServer();
  const pool = createFakePool(() => ({ rows: [] }));
  registerAdminTools(server, pool);
  const { handler } = server.tools.get('admin_set_content_status');
  const result = await handler({ ids: [], status: 'published' });
  assert.equal(result.isError, true);
});

test('admin_set_user_status suspends users and revokes their sessions', async () => {
  const server = createFakeServer();
  const pool = createFakePool((sql) => {
    if (sql.includes('UPDATE users')) return { rows: [{ id: 'u1' }], rowCount: 1 };
    return { rows: [] };
  });
  registerAdminTools(server, pool);
  const { handler } = server.tools.get('admin_set_user_status');
  const result = await handler({ ids: ['u1'], status: 'suspended' });
  const payload = JSON.parse(result.content[0].text);
  assert.deepEqual(payload.ids, ['u1']);
  const revoke = pool.calls.find((call) => call.sql.includes('DELETE FROM user_sessions'));
  assert.ok(revoke, 'expected sessions to be revoked');
});

test('admin_list_content paginates using listAdminContent', async () => {
  const server = createFakeServer();
  const pool = createFakePool((sql) => {
    if (sql.includes('count(*)')) return { rows: [{ total: 1 }] };
    return {
      rows: [{ id: 'a', content_type: 'word', title: 'apple', status: 'published' }],
      rowCount: 1,
    };
  });
  registerAdminTools(server, pool);
  const { handler } = server.tools.get('admin_list_content');
  const result = await handler({ page: 1, pageSize: 10 });
  const payload = JSON.parse(result.content[0].text);
  assert.equal(payload.total, 1);
  assert.equal(payload.items[0].title, 'apple');
});

test('admin_list_users filters by query and status', async () => {
  const server = createFakeServer();
  const pool = createFakePool((sql, values) => {
    assert.deepEqual(values, ['%read%', 'active']);
    return {
      rows: [{ id: 'u1', email: 'reader@example.com', display_name: 'Reader', status: 'active' }],
    };
  });
  registerAdminTools(server, pool);
  const { handler } = server.tools.get('admin_list_users');
  const result = await handler({ q: 'read', status: 'active' });
  const payload = JSON.parse(result.content[0].text);
  assert.equal(payload.users.length, 1);
});

test('registerProgressTools registers exactly one self-service tool', () => {
  const server = createFakeServer();
  registerProgressTools(server, {}, { principal_kind: 'user', principal_id: 'u1' });
  assert.deepEqual([...server.tools.keys()], ['get_my_learning_summary']);
});

test('get_my_learning_summary refuses an admin principal (no personal learning data)', async () => {
  const server = createFakeServer();
  const pool = createFakePool(() => ({ rows: [] }));
  registerProgressTools(server, pool, { principal_kind: 'admin', principal_id: 'admin@example.com' });
  const { handler } = server.tools.get('get_my_learning_summary');
  const result = await handler({});
  assert.equal(result.isError, true);
  assert.equal(pool.calls.length, 0);
});

test('get_my_learning_summary queries user_backups scoped to the token principal', async () => {
  const server = createFakeServer();
  const pool = createFakePool((sql, values) => {
    if (sql.includes('FROM user_backups WHERE user_id')) {
      assert.deepEqual(values, ['u1']);
      return {
        rows: [{
          payload: {
            learning_items: [{ id: 'w1', term: 'neighbor', translation: '鄰居', item_type: 'word' }],
            review_states: [],
            mistakes: [],
            review_logs: [],
            wordbook: [],
          },
          server_updated_at: '2026-08-02T00:00:00.000Z',
        }],
      };
    }
    return { rows: [] };
  });
  registerProgressTools(server, pool, { principal_kind: 'user', principal_id: 'u1' });
  const { handler } = server.tools.get('get_my_learning_summary');
  const result = await handler({});
  assert.equal(result.isError, undefined);
  const payload = JSON.parse(result.content[0].text);
  assert.equal(payload.hasBackup, true);
  assert.equal(payload.totals.learningItems, 1);
});

test('get_my_learning_summary reports hasBackup=false when the account never synced', async () => {
  const server = createFakeServer();
  const pool = createFakePool(() => ({ rows: [] }));
  registerProgressTools(server, pool, { principal_kind: 'user', principal_id: 'u2' });
  const { handler } = server.tools.get('get_my_learning_summary');
  const result = await handler({});
  const payload = JSON.parse(result.content[0].text);
  assert.equal(payload.hasBackup, false);
});

test('admin_dashboard aggregates users/content/backups counts', async () => {
  const server = createFakeServer();
  const pool = createFakePool((sql) => {
    if (sql.includes('FROM users')) return { rows: [{ total: 2, active: 1, new_30_days: 1 }] };
    if (sql.includes('FROM content_items')) return { rows: [{ total: 5, published: 3, draft: 2 }] };
    if (sql.includes('FROM user_backups')) return { rows: [{ total: 1, bytes: 100 }] };
    return { rows: [] };
  });
  registerAdminTools(server, pool);
  const { handler } = server.tools.get('admin_dashboard');
  const result = await handler({});
  const payload = JSON.parse(result.content[0].text);
  assert.equal(payload.users.total, 2);
  assert.equal(payload.content.published, 3);
});
