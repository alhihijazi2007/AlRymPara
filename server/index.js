import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { loadEnv } from './env.js';
import { handleApiRequest } from './api.js';

loadEnv();

const ROOT_DIR = process.cwd();
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const PUBLIC_UPLOADS = path.join(ROOT_DIR, 'public', 'images', 'uploads');
const PORT = Number(process.env.PORT) || 4173;
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon'
};

function serveStaticFile(filePath, res) {
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=604800'
  });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);

  if (urlPath.startsWith('/api/')) {
    const handled = await handleApiRequest(req, res);
    if (handled !== false) return;
  }

  // Runtime uploaded images saved to public/images/uploads
  if (urlPath.startsWith('/images/uploads/')) {
    const safeName = path.basename(urlPath);
    const upPath = path.join(PUBLIC_UPLOADS, safeName);
    if (fs.existsSync(upPath) && fs.statSync(upPath).isFile()) {
      return serveStaticFile(upPath, res);
    }
  }

  let targetRel = urlPath;
  if (urlPath === '/' || urlPath === '') targetRel = '/index.html';
  else if (urlPath === '/admin' || urlPath === '/admin/') targetRel = '/admin.html';

  const resolved = path.normalize(path.join(DIST_DIR, targetRel));
  if (!resolved.startsWith(DIST_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
    return serveStaticFile(resolved, res);
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});

server.listen(PORT, HOST, () => {
  console.log(`AL-RYM PARA server listening on http://localhost:${PORT}/ (admin: /admin)`);
});
