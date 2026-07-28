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

const uniqueTexts = [...new Set(values.map((value) => value.trim()).filter(Boolean))];
let completed = 0;
for (const text of uniqueTexts) {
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
  if (!response.ok) {
    throw new Error(
      `Failed at item ${completed + 1} (${response.status}): ` +
        `${await response.text()}`,
    );
  }
  completed += 1;
  console.log(`[${completed}/${uniqueTexts.length}] ${text}`);
}
