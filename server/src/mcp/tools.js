import { z } from 'zod';

import {
  CONTENT_STATUSES,
  CONTENT_TYPES,
  USER_STATUSES,
  contentInput,
  deleteContentById,
  getAdminDashboard,
  insertContentRow,
  listAdminContent,
  listAdminUsers,
  publicContent,
  setContentStatus,
  setUserStatus,
  updateContentRow,
  validateContent,
} from '../admin-routes.js';
import {
  getDictionaryEntryById,
  listPublishedContent,
  searchDictionaryEntries,
  SOURCES,
} from '../dictionary-queries.js';

function jsonResult(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

function errorResult(message) {
  return { content: [{ type: 'text', text: message }], isError: true };
}

const CONTENT_TYPE_ENUM = z.enum([...CONTENT_TYPES]);
const CONTENT_STATUS_ENUM = z.enum([...CONTENT_STATUSES]);
const USER_STATUS_ENUM = z.enum([...USER_STATUSES]);

const CONTENT_FIELDS_SHAPE = {
  contentType: CONTENT_TYPE_ENUM,
  title: z.string().min(1).max(160),
  english: z.string().min(1).max(4000),
  chinese: z.string().max(4000).optional(),
  partOfSpeech: z.string().max(80).optional(),
  definition: z.string().max(4000).optional(),
  explanation: z.string().max(8000).optional(),
  exampleSentence: z.string().max(4000).optional(),
  exampleTranslation: z.string().max(4000).optional(),
  difficulty: z.string().max(40).optional(),
  tags: z.array(z.string()).optional(),
  sourceName: z.string().max(200).optional(),
  sourceUrl: z.string().max(1000).optional(),
  sourceRecordId: z.string().max(300).optional(),
  licenseId: z.string().max(120).optional(),
  attribution: z.string().max(1000).optional(),
  status: CONTENT_STATUS_ENUM.optional(),
};

export function registerReadTools(server, pool) {
  server.registerTool(
    'search_dictionary',
    {
      title: '查詢字典',
      description:
        '在 Open English WordNet 字典中依字首搜尋單字，回傳詞性、釋義、例句與同義詞。',
      inputSchema: {
        q: z.string().min(1).max(100).describe('要搜尋的英文字（字首比對）'),
        pos: z
          .enum(['n', 'v', 'a', 's', 'r'])
          .optional()
          .describe('限定詞性：n=名詞 v=動詞 a=形容詞 s=形容詞衛星 r=副詞'),
        limit: z.number().int().min(1).max(100).optional().describe('回傳筆數上限，預設 20'),
      },
    },
    async ({ q, pos, limit }) =>
      jsonResult(await searchDictionaryEntries(pool, { q, pos: pos ?? null, limit: limit ?? 20 })),
  );

  server.registerTool(
    'get_dictionary_entry',
    {
      title: '取得字典條目',
      description: '依 ID 取得單一字典條目的完整內容。',
      inputSchema: { id: z.string().min(1).describe('字典條目 ID') },
    },
    async ({ id }) => {
      const entry = await getDictionaryEntryById(pool, id);
      if (!entry) return errorResult(`找不到字典條目：${id}`);
      return jsonResult(entry);
    },
  );

  server.registerTool(
    'list_content',
    {
      title: '列出已發布的學習內容',
      description: '列出已發布（published）的單字、文法或句子學習內容，最多 500 筆。',
      inputSchema: {
        type: CONTENT_TYPE_ENUM.optional().describe(
          '內容類型：word/grammar/sentence，留空表示全部',
        ),
      },
    },
    async ({ type }) => {
      const rows = await listPublishedContent(pool, { type: type ?? '' });
      return jsonResult({ items: rows.map(publicContent) });
    },
  );

  server.registerTool(
    'get_sources',
    {
      title: '取得資料來源與授權資訊',
      description: '取得字典與學習內容所使用的資料來源、版本與授權條款。',
      inputSchema: {},
    },
    async () => jsonResult({ sources: SOURCES }),
  );
}

export function registerAdminTools(server, pool) {
  server.registerTool(
    'admin_list_content',
    {
      title: '（管理）列出學習內容',
      description:
        '依關鍵字、類型、發布狀態分頁列出學習內容，包含草稿與封存項目（一般使用者查詢請改用 list_content）。',
      inputSchema: {
        q: z.string().max(120).optional(),
        type: CONTENT_TYPE_ENUM.optional(),
        status: CONTENT_STATUS_ENUM.optional(),
        page: z.number().int().min(1).optional(),
        pageSize: z.number().int().min(1).max(200).optional(),
      },
    },
    async ({ q, type, status, page, pageSize }) =>
      jsonResult(
        await listAdminContent(pool, {
          q: q ?? '',
          type: type ?? '',
          status: status ?? '',
          page: page ?? 1,
          pageSize: pageSize ?? 50,
        }),
      ),
  );

  server.registerTool(
    'admin_create_content',
    {
      title: '（管理）新增學習內容',
      description: '新增一筆單字、文法或句子學習內容（不指定 status 時預設為草稿，需另外發布）。',
      inputSchema: CONTENT_FIELDS_SHAPE,
    },
    async (args) => {
      const input = contentInput(args);
      const error = validateContent(input);
      if (error) return errorResult(error);
      const row = await insertContentRow(pool, input);
      return jsonResult({ item: publicContent(row) });
    },
  );

  server.registerTool(
    'admin_update_content',
    {
      title: '（管理）更新學習內容',
      description: '以 ID 覆蓋更新一筆學習內容的完整內容。',
      inputSchema: { id: z.string().min(1), ...CONTENT_FIELDS_SHAPE },
    },
    async ({ id, ...rest }) => {
      const input = contentInput(rest);
      const error = validateContent(input);
      if (error) return errorResult(error);
      const row = await updateContentRow(pool, id, input);
      if (!row) return errorResult(`找不到學習內容：${id}`);
      return jsonResult({ item: publicContent(row) });
    },
  );

  server.registerTool(
    'admin_set_content_status',
    {
      title: '（管理）設定內容發布狀態',
      description:
        '批次將指定 ID 的學習內容設為 draft（草稿）、published（已發布）或 archived（封存）。',
      inputSchema: {
        ids: z.array(z.string().min(1)).min(1).describe('學習內容 ID 陣列'),
        status: CONTENT_STATUS_ENUM,
      },
    },
    async ({ ids, status }) => {
      const result = await setContentStatus(pool, { ids, status });
      if (result.error) return errorResult(result.message);
      return jsonResult(result);
    },
  );

  server.registerTool(
    'admin_delete_content',
    {
      title: '（管理）刪除學習內容',
      description: '永久刪除一筆學習內容。此操作無法復原，執行前請先與使用者確認。',
      inputSchema: { id: z.string().min(1) },
    },
    async ({ id }) => {
      const deleted = await deleteContentById(pool, id);
      if (!deleted) return errorResult(`找不到學習內容：${id}`);
      return jsonResult({ deleted: deleted.id });
    },
  );

  server.registerTool(
    'admin_list_users',
    {
      title: '（管理）列出使用者',
      description: '依關鍵字與帳號狀態列出 App 使用者（最多 200 筆）。',
      inputSchema: {
        q: z.string().max(120).optional(),
        status: USER_STATUS_ENUM.optional(),
      },
    },
    async ({ q, status }) =>
      jsonResult(await listAdminUsers(pool, { q: q ?? '', status: status ?? '' })),
  );

  server.registerTool(
    'admin_set_user_status',
    {
      title: '（管理）設定使用者帳號狀態',
      description:
        '批次將指定 ID 的使用者設為 active（啟用）或 suspended（停權）；停權會同時撤銷其所有登入工作階段。',
      inputSchema: {
        ids: z.array(z.string().min(1)).min(1),
        status: USER_STATUS_ENUM,
      },
    },
    async ({ ids, status }) => {
      const result = await setUserStatus(pool, { ids, status });
      if (result.error) return errorResult(result.message);
      return jsonResult(result);
    },
  );

  server.registerTool(
    'admin_dashboard',
    {
      title: '（管理）儀表板統計',
      description: '取得使用者、學習內容與備份的總覽統計數字。',
      inputSchema: {},
    },
    async () => jsonResult(await getAdminDashboard(pool)),
  );
}
