import { handleApiRequest } from '../server/api.js';

export default async function handler(req, res) {
  try {
    // Reconstruct the exact original /api/... pathname + query string from Vercel's rewrite
    const incoming = new URL(req.url || '/', 'http://localhost');
    const forwardedPath = incoming.searchParams.get('__path');
    if (forwardedPath !== null) {
      let decoded = '';
      try {
        decoded = decodeURIComponent(forwardedPath);
      } catch {
        decoded = '';
      }
      if (
        !decoded ||
        !/^\/api\/[a-zA-Z0-9/_-]*$/.test(decoded) ||
        decoded.includes('..') ||
        decoded.includes('//') ||
        /[\x00-\x1f\x7f\\]/.test(decoded)
      ) {
        res.writeHead(400, {
          'Content-Type': 'application/json; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store'
        });
        res.end(JSON.stringify({ error: 'Invalid API path' }));
        return;
      }
      incoming.searchParams.delete('__path');
      const rest = incoming.searchParams.toString();
      req.url = rest ? `${forwardedPath}?${rest}` : forwardedPath;
    }

    const handled = await handleApiRequest(req, res);
    if (handled === false && !res.headersSent) {
      res.writeHead(404, {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store'
      });
      res.end(JSON.stringify({ error: 'API route not found' }));
    }
  } catch (err) {
    console.error(JSON.stringify({ ts: new Date().toISOString(), level: 'error', event: 'handler.unhandled', message: String(err?.message || 'error').slice(0, 200) }));
    if (!res.headersSent) {
      res.writeHead(500, {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store'
      });
      res.end(JSON.stringify({ error: 'Internal server error' }));
    }
  }
}
