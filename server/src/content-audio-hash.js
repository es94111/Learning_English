import { normalizeSpeechText, sha256Hex } from './audio-key.js';

const BACKFILL_BATCH_SIZE = 500;

// 與 audio-key.js 的 createAudioCacheKey 使用同一套正規化＋雜湊規則，這樣才能直接
// 拿 content_items.english_text_hash / example_text_hash 去比對 audio_assets.text_hash。
export function computeContentTextHashes({ english, exampleSentence }) {
  return {
    englishTextHash: english ? sha256Hex(normalizeSpeechText(english)) : null,
    exampleTextHash: exampleSentence
      ? sha256Hex(normalizeSpeechText(exampleSentence))
      : null,
  };
}

// content_items 新增 english_text_hash / example_text_hash 欄位後，既有資料要先補齊，
// 「有沒有 TTS 語音」清單篩選與列表上的來源標註才找得到舊資料的語音紀錄。新增/編輯
// 內容時這兩欄會即時算好寫入（見 admin-routes.js），這裡只處理欄位仍是 NULL 的既有
// 資料，可安全地在每次啟動時重複執行。
export async function backfillContentAudioTextHashes(pool) {
  let updated = 0;
  for (;;) {
    const { rows } = await pool.query(
      `SELECT id, english, example_sentence FROM content_items
        WHERE english_text_hash IS NULL
           OR (example_sentence <> '' AND example_text_hash IS NULL)
        LIMIT $1`,
      [BACKFILL_BATCH_SIZE],
    );
    if (!rows.length) break;
    for (const row of rows) {
      const { englishTextHash, exampleTextHash } = computeContentTextHashes({
        english: row.english,
        exampleSentence: row.example_sentence,
      });
      await pool.query(
        `UPDATE content_items
            SET english_text_hash = $2, example_text_hash = $3
          WHERE id = $1`,
        [row.id, englishTextHash, exampleTextHash],
      );
      updated += 1;
    }
  }
  return updated;
}
