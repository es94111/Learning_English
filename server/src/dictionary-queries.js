const POS_VALUES = new Set(['n', 'v', 'a', 's', 'r']);
const CONTENT_TYPES = new Set(['word', 'grammar', 'sentence']);

export function parseLimit(value, fallback = 20, max = 100) {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isInteger(parsed)
    ? Math.min(max, Math.max(1, parsed))
    : fallback;
}

export function normalizePos(value) {
  return typeof value === 'string' && POS_VALUES.has(value) ? value : null;
}

const DICTIONARY_SELECT = `
  SELECT id, lemma, part_of_speech, definition, examples,
         syntactic_frames, synonyms, source_name, source_version,
         source_url, license_id, attribution
    FROM dictionary_entries`;

export async function searchDictionaryEntries(pool, { q, pos = null, limit = 20 }) {
  const result = await pool.query(
    `${DICTIONARY_SELECT}
      WHERE lemma ILIKE $1
        AND ($2::text IS NULL OR part_of_speech = $2)
      ORDER BY CASE
                 WHEN lower(lemma) = lower(rtrim($1::text, '%')) THEN 0
                 ELSE 1
               END,
               length(lemma), lemma
      LIMIT $3`,
    [`${q}%`, pos, limit],
  );
  return { entries: result.rows, count: result.rowCount };
}

export async function getDictionaryEntryById(pool, id) {
  const result = await pool.query(`${DICTIONARY_SELECT} WHERE id = $1`, [id]);
  return result.rows[0] ?? null;
}

const CONTENT_SELECT = `
  SELECT id, content_type, title, english, chinese, part_of_speech,
         definition, explanation, example_sentence, example_translation,
         additional_examples, difficulty, tags, source_name, source_url,
         source_record_id, license_id, attribution, status, created_at,
         updated_at
    FROM content_items`;

export async function listPublishedContent(
  pool,
  { type = '', limit = 500, offset = 0 } = {},
) {
  const safeLimit = Math.min(1000, Math.max(1, Number.parseInt(limit, 10) || 500));
  const safeOffset = Math.max(0, Number.parseInt(offset, 10) || 0);
  const result = await pool.query(
    `${CONTENT_SELECT}
      WHERE status = 'published'
        AND ($1 = '' OR content_type = $1)
      ORDER BY updated_at DESC, id DESC
      LIMIT $2 OFFSET $3`,
    [CONTENT_TYPES.has(type) ? type : '', safeLimit, safeOffset],
  );
  return result.rows;
}

export const SOURCES = [
  {
    name: 'Open English WordNet',
    version: '2025',
    url: 'https://en-word.net/',
    license: 'CC-BY-4.0',
    attribution:
      'Open English WordNet by the Open English WordNet Community.',
    usage:
      '詞義、詞性、同義詞、例句與動詞次分類框架；完整文法課程需另行撰寫與審核。',
  },
];
