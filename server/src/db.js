import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;
const here = path.dirname(fileURLToPath(import.meta.url));

export function createDatabase(config) {
  return new Pool({
    connectionString: config.url,
    ssl: config.ssl ? { rejectUnauthorized: false } : false,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
}

export async function migrateDatabase(pool) {
  const migrationsDirectory = path.join(here, 'migrations');
  const migrationNames = (await fs.readdir(migrationsDirectory))
    .filter((name) => name.endsWith('.sql'))
    .sort();
  for (const name of migrationNames) {
    const migration = await fs.readFile(
      path.join(migrationsDirectory, name),
      'utf8',
    );
    await pool.query(migration);
  }
}

export async function findAudioById(pool, id) {
  const result = await pool.query(
    `SELECT id, text_value, provider, model, voice, speed, object_key,
            mime_type, byte_size, sha256, status, created_at
       FROM audio_assets
      WHERE id = $1`,
    [id],
  );
  return result.rows[0] ?? null;
}

// 不比對 voice:只要這段文字有任何一筆「已完成」的語音就算數,取最新一筆。這樣
// 切換 TTS_PROVIDER 或改任何語音相關環境變數,都不會讓既有音檔在查詢端消失。
export async function findReadyAudioByText(pool, textHash) {
  const result = await pool.query(
    `SELECT id, text_value, provider, model, voice, speed, object_key,
            mime_type, byte_size, sha256, status, created_at
       FROM audio_assets
      WHERE text_hash = $1 AND status = 'ready'
      ORDER BY created_at DESC
      LIMIT 1`,
    [textHash],
  );
  return result.rows[0] ?? null;
}

export async function findReadyAudioTextHashes(pool, textHashes) {
  if (!textHashes.length) return new Set();
  const result = await pool.query(
    `SELECT DISTINCT text_hash FROM audio_assets
      WHERE text_hash = ANY($1::text[]) AND status = 'ready'`,
    [textHashes],
  );
  return new Set(result.rows.map((row) => row.text_hash));
}

export async function reserveAudio(pool, asset) {
  const result = await pool.query(
    `INSERT INTO audio_assets (
       id, text_hash, text_value, provider, model, voice, instructions,
       speed, object_key, mime_type, status
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'generating')
     ON CONFLICT (id) DO UPDATE
       SET status = 'generating', error_message = NULL, updated_at = now()
       WHERE audio_assets.status = 'failed'
          OR (
            audio_assets.status = 'generating'
            AND audio_assets.updated_at < now() - interval '10 minutes'
          )
     RETURNING id, status`,
    [
      asset.id,
      asset.textHash,
      asset.text,
      asset.provider,
      asset.model,
      asset.voice,
      asset.instructions,
      asset.speed ?? null,
      asset.objectKey,
      asset.mimeType,
    ],
  );
  if (result.rows[0]) return { claimed: true, row: result.rows[0] };
  return { claimed: false, row: await findAudioById(pool, asset.id) };
}

export async function markAudioReady(pool, id, { byteSize, sha256 }) {
  await pool.query(
    `UPDATE audio_assets
        SET status = 'ready', byte_size = $2, sha256 = $3,
            error_message = NULL, updated_at = now()
      WHERE id = $1`,
    [id, byteSize, sha256],
  );
}

// 管理後台「刪除語音」用：同一段文字可能因切換 provider/voice 而留下多筆
// audio_assets(見 TTS_VOICE_SLOT_ALIASES),一併刪除全部,讓該文字回到「尚未
// 產生語音」狀態,可以乾淨地重新產生。回傳被刪除的 object_key 供呼叫端清 S3。
export async function deleteAudioAssetsByTextHash(pool, textHash) {
  const result = await pool.query(
    `DELETE FROM audio_assets WHERE text_hash = $1 RETURNING id, object_key`,
    [textHash],
  );
  return result.rows;
}

export async function markAudioFailed(pool, id, error) {
  await pool.query(
    `UPDATE audio_assets
        SET status = 'failed', error_message = $2, updated_at = now()
      WHERE id = $1`,
    [id, String(error).slice(0, 2000)],
  );
}
