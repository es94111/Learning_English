import { setTimeout as delay } from 'node:timers/promises';

import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { backfillContentAudioTextHashes } from './content-audio-hash.js';
import { createDatabase, failStaleTtsBatchJobs, migrateDatabase } from './db.js';
import { createStorage } from './storage.js';
import { TtsManager } from './tts-settings.js';

async function retry(label, operation, attempts = 20) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt === attempts) break;
      console.warn(
        `${label} not ready (${attempt}/${attempts}): ${error.message}`,
      );
      await delay(Math.min(5_000, attempt * 500));
    }
  }
  throw lastError;
}

const config = loadConfig();
const pool = createDatabase(config.database);
const storage = createStorage(config.s3);

await retry('database', () => migrateDatabase(pool));
const backfilledHashes = await backfillContentAudioTextHashes(pool);
if (backfilledHashes) {
  console.log(`Backfilled TTS text hash for ${backfilledHashes} content item(s).`);
}
const staleBatchJobs = await failStaleTtsBatchJobs(pool);
if (staleBatchJobs) {
  console.log(`Marked ${staleBatchJobs} interrupted TTS batch job(s) as failed.`);
}
await retry('object storage', () => storage.ensureBucket());

const app = await buildApp({
  config,
  pool,
  storage,
  // 以 DB 設定為準的動態 TTS provider：管理後台改 API key／模型／provider
  // 後，不必重啟伺服器即可生效（未設定處沿用環境變數）。
  ttsManager: new TtsManager({ envTts: config.tts, pool }),
});

async function close(signal) {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  await pool.end();
  process.exit(0);
}

process.on('SIGTERM', () => void close('SIGTERM'));
process.on('SIGINT', () => void close('SIGINT'));

await app.listen({ host: config.host, port: config.port });
