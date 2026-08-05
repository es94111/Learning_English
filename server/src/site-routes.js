import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDirectory = path.join(here, '..', 'public');
const appIconPaths = [
  path.join(publicDirectory, 'app-icon.png'),
  path.join(here, '..', '..', 'assets', 'branding', 'app_icon.png'),
];

async function asset(name) {
  return fs.readFile(path.join(publicDirectory, name));
}

async function htmlAsset(name, request) {
  const html = await fs.readFile(path.join(publicDirectory, name), 'utf8');
  const baseUrl = `${request.protocol}://${request.host}`;
  return html.replaceAll('{{PUBLIC_BASE_URL}}', baseUrl);
}

// Each admin section gets its own second-level path so it's bookmarkable and
// has real browser history; admin.js maps these same paths to sections
// (sectionPaths in admin.js must stay in sync with this list).
const ADMIN_SECTION_PATHS = [
  '/admin/overview',
  '/admin/learning_library',
  '/admin/people',
  '/admin/access_control',
  '/admin/tts',
];

export function registerSiteRoutes(app) {
  app.get('/', async (request, reply) => {
    reply
      .type('text/html; charset=utf-8')
      .header('Cache-Control', 'no-cache');
    return htmlAsset('index.html', request);
  });
  app.get('/privacy', async (request, reply) => {
    reply
      .type('text/html; charset=utf-8')
      .header('Cache-Control', 'no-cache');
    return htmlAsset('privacy.html', request);
  });
  app.get('/admin', async (_request, reply) => {
    reply
      .type('text/html; charset=utf-8')
      .header('Cache-Control', 'no-store');
    return asset('admin.html');
  });
  for (const sectionPath of ADMIN_SECTION_PATHS) {
    app.get(sectionPath, async (_request, reply) => {
      reply
        .type('text/html; charset=utf-8')
        .header('Cache-Control', 'no-store');
      return asset('admin.html');
    });
  }
  app.get('/assets/site.css', async (_request, reply) => {
    reply.type('text/css; charset=utf-8').header('Cache-Control', 'public, max-age=3600');
    return asset('site.css');
  });
  app.get('/assets/admin.js', async (_request, reply) => {
    reply
      .type('text/javascript; charset=utf-8')
      .header('Cache-Control', 'no-cache');
    return asset('admin.js');
  });
  app.get('/assets/content-import-example.json', async (_request, reply) => {
    reply
      .type('application/json; charset=utf-8')
      .header('Cache-Control', 'public, max-age=3600')
      .header(
        'Content-Disposition',
        'attachment; filename="content-import-example.json"',
      );
    return asset('content-import-example.json');
  });
  app.get('/assets/og.png', async (_request, reply) => {
    reply
      .type('image/png')
      .header('Cache-Control', 'public, max-age=86400');
    return asset('og.png');
  });
  app.get('/assets/app-icon.png', async (_request, reply) => {
    reply
      .type('image/png')
      .header('Cache-Control', 'public, max-age=86400');
    for (const candidate of appIconPaths) {
      try {
        return await fs.readFile(candidate);
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
      }
    }
    return reply.code(404).send();
  });
}
