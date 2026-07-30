import fs from 'node:fs/promises';

function usage() {
  console.error(
    'Usage: node scripts/pregenerate.mjs <texts.json> [api-url]\n' +
      'Environment: ADMIN_API_KEY, CONTENT_AUDIO_VOICE (optional)',
  );
  process.exit(2);
}

const [, , inputPath, apiUrl = 'http://localhost:8080'] = process.argv;
if (!inputPath || !process.env.ADMIN_API_KEY) usage();

const values = JSON.parse(await fs.readFile(inputPath, 'utf8'));
if (!Array.isArray(values) || !values.every((value) => typeof value === 'string')) {
  throw new TypeError('Input must be a JSON array of strings.');
}

// The synthesize endpoint is capped at 30 req/min (see server/src/app.js);
// pace requests below that so a large batch doesn't trip it.
const SYNTHESIZE_DELAY_MS = 2200;
const MAX_RATE_LIMIT_RETRIES = 5;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function synthesize(text) {
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(
      `${apiUrl.replace(/\/$/, '')}/v1/admin/audio/synthesize`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Key': process.env.ADMIN_API_KEY,
        },
        body: JSON.stringify({
          text,
          voice: process.env.CONTENT_AUDIO_VOICE || undefined,
        }),
      },
    );
    if (response.status !== 429 || attempt >= MAX_RATE_LIMIT_RETRIES) {
      return response;
    }
    const retryAfterSeconds = Number.parseInt(
      response.headers.get('retry-after') ?? '',
      10,
    );
    const waitMs = Number.isInteger(retryAfterSeconds)
      ? retryAfterSeconds * 1000 + 500
      : 5000;
    console.warn(`Rate limited, waiting ${Math.round(waitMs / 1000)}s before retry...`);
    await sleep(waitMs);
  }
}

const uniqueTexts = [...new Set(values.map((value) => value.trim()).filter(Boolean))];
let completed = 0;
for (const text of uniqueTexts) {
  if (completed > 0) await sleep(SYNTHESIZE_DELAY_MS);
  const response = await synthesize(text);
  if (!response.ok) {
    throw new Error(
      `Failed at item ${completed + 1} (${response.status}): ` +
        `${await response.text()}`,
    );
  }
  completed += 1;
  console.log(`[${completed}/${uniqueTexts.length}] ${text}`);
}
