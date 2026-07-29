import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDirectory = path.join(here, '..', 'public');
const html = fs.readFileSync(path.join(publicDirectory, 'admin.html'), 'utf8');
const javascript = fs.readFileSync(
  path.join(publicDirectory, 'admin.js'),
  'utf8',
);
const htmlIds = new Set(
  [...html.matchAll(/id="([^"]+)"/g)].map((match) => match[1]),
);
const referencedIds = new Set(
  [...javascript.matchAll(/element\('([^']+)'\)/g)].map((match) => match[1]),
);
const missing = [...referencedIds].filter((id) => !htmlIds.has(id));
if (missing.length) {
  throw new Error(`Admin JavaScript references missing IDs: ${missing.join(', ')}`);
}
console.log(`Verified ${referencedIds.size} admin DOM references.`);

