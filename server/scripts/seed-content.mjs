import fs from 'node:fs/promises';

function usage() {
  console.error(
    'Usage: node scripts/seed-content.mjs <content.json> [api-url]\n' +
      'Environment: ADMIN_API_KEY',
  );
  process.exit(2);
}

const [, , inputPath, apiUrl = 'http://localhost:8080'] = process.argv;
if (!inputPath || !process.env.ADMIN_API_KEY) usage();

const baseUrl = apiUrl.replace(/\/$/, '');
const headers = {
  'Content-Type': 'application/json',
  'X-Admin-Key': process.env.ADMIN_API_KEY,
};

const items = JSON.parse(await fs.readFile(inputPath, 'utf8'));
if (!Array.isArray(items)) {
  throw new TypeError('Input must be a JSON array of content items.');
}

const existingResponse = await fetch(`${baseUrl}/v1/admin/content?type=word`, {
  headers,
});
if (!existingResponse.ok) {
  throw new Error(
    `Failed to load existing content (${existingResponse.status}): ` +
      `${await existingResponse.text()}`,
  );
}
const { items: existingItems } = await existingResponse.json();
const existingTitles = new Set(
  existingItems.map((item) => item.title.trim().toLowerCase()),
);

let created = 0;
let skipped = 0;
for (const [index, item] of items.entries()) {
  const title = (item.title ?? '').trim();
  if (!title) {
    console.warn(`[${index + 1}/${items.length}] skipped: missing title`);
    continue;
  }
  if (existingTitles.has(title.toLowerCase())) {
    skipped += 1;
    console.log(`[${index + 1}/${items.length}] skip (exists): ${title}`);
    continue;
  }
  const response = await fetch(`${baseUrl}/v1/admin/content`, {
    method: 'POST',
    headers,
    body: JSON.stringify(item),
  });
  if (!response.ok) {
    throw new Error(
      `Failed at "${title}" (${response.status}): ${await response.text()}`,
    );
  }
  created += 1;
  existingTitles.add(title.toLowerCase());
  console.log(`[${index + 1}/${items.length}] created: ${title}`);
}

console.log(`Done. Created ${created}, skipped ${skipped} (already existed).`);
