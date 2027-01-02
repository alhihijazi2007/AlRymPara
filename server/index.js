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

const ALLOWED_UPLOAD_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const BLOCKED_EXTS = new Set(['.map', '.env', '.bak', '.sql', '.log', '.sh', '.ps1']);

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

const CSP_VALUE = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: https: blob:",
  "media-src 'self' https: blob:",
  "connect-src 'self'"
].join('; ');

function buildSecurityHeaders(req, { isAdmin = false, isUpload = false } = {}) {
  const isHttps = Boolean(req.socket?.encrypted) || String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'https';
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self), payment=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'X-DNS-Prefetch-Control': 'off',
    'X-Permitted-Cross-Domain-Policies': 'none',
    'Content-Security-Policy': isUpload ? "default-src 'none'; sandbox" : CSP_VALUE
  };
  if (isHttps || process.env.NODE_ENV === 'production') {
    headers['Strict-Transport-Security'] = 'max-age=63072000; includeSubDomains; preload';
  }
  if (isAdmin) {
    headers['X-Robots-Tag'] = 'noindex, nofollow, noarchive';
  }
  return headers;
}

function isBlockedPath(urlPath) {
  const normalized = String(urlPath || '').replace(/\\/g, '/');
  if (normalized.includes('\0')) return true;
  const parts = normalized.split('/').filter(Boolean);
  if (parts.some((p) => p.startsWith('.') || p === '..')) return true;
  if (/^\/(?:server|data|src|supabase|scripts|docs|backups|api\/handler|package(?:-lock)?\.json|vite\.config|vercel\.json)/i.test(normalized)) return true;
  const ext = path.extname(normalized).toLowerCase();
  if (BLOCKED_EXTS.has(ext)) return true;
  return false;
}

function serveStaticFile(req, filePath, res, opts = {}) {
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache, no-store, must-revalidate' : 'public, max-age=604800',
    ...buildSecurityHeaders(req, opts)
  });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    // Redirect HTTP -> HTTPS in production behind a TLS-terminating proxy
    const xfProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
    if (process.env.NODE_ENV === 'production' && xfProto === 'http' && req.headers.host) {
      res.writeHead(308, { Location: `https://${req.headers.host}${req.url || '/'}` });
      return res.end();
    }

    let urlPath = '/';
    try {
      urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    } catch {
      res.writeHead(400, buildSecurityHeaders(req));
      return res.end('Bad request');
    }

    if (urlPath.startsWith('/api/')) {
      const handled = await handleApiRequest(req, res);
      if (handled !== false) return;
    }

    if (isBlockedPath(urlPath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...buildSecurityHeaders(req) });
      return res.end('Not found');
    }

    // Runtime uploaded images saved to public/images/uploads (strict ext allowlist + sandbox CSP)
    if (urlPath.startsWith('/images/uploads/')) {
      const safeName = path.basename(urlPath);
      const ext = path.extname(safeName).toLowerCase();
      if (!ALLOWED_UPLOAD_EXTS.has(ext) || !/^[a-z0-9._-]+$/i.test(safeName)) {
        res.writeHead(404, buildSecurityHeaders(req));
        return res.end('Not found');
      }
      const upPath = path.resolve(PUBLIC_UPLOADS, safeName);
      if (upPath.startsWith(PUBLIC_UPLOADS + path.sep) && fs.existsSync(upPath) && fs.statSync(upPath).isFile()) {
        return serveStaticFile(req, upPath, res, { isUpload: true });
      }
      res.writeHead(404, buildSecurityHeaders(req));
      return res.end('Not found');
    }

    let targetRel = urlPath;
    let isAdmin = false;
    if (urlPath === '/' || urlPath === '') targetRel = '/index.html';
    else if (urlPath === '/admin' || urlPath === '/admin/' || urlPath === '/admin.html') {
      targetRel = '/admin.html';
      isAdmin = true;
    }

    const resolved = path.resolve(DIST_DIR, '.' + targetRel.replace(/\\/g, '/'));
    if (!resolved.startsWith(DIST_DIR + path.sep)) {
      res.writeHead(403, buildSecurityHeaders(req));
      return res.end('Forbidden');
    }

    if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
      return serveStaticFile(req, resolved, res, { isAdmin });
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...buildSecurityHeaders(req) });
    res.end('Not found');
  } catch (err) {
    console.error(JSON.stringify({ ts: new Date().toISOString(), level: 'error', event: 'static.error', message: String(err?.message || 'error').slice(0, 200) }));
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8', ...buildSecurityHeaders(req) });
      res.end('Internal server error');
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`AL-RYM PARA server listening on http://localhost:${PORT}/ (admin: /admin)`);
});
