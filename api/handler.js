import { handleApiRequest } from '../server/api.js';

export default async function handler(req, res) {
  // Reconstruct the exact original /api/... pathname + query string from Vercel's rewrite
  const incoming = new URL(req.url || '/', 'http://localhost');
  const forwardedPath = incoming.searchParams.get('__path');
  if (forwardedPath && forwardedPath.startsWith('/api/')) {
    incoming.searchParams.delete('__path');
    const rest = incoming.searchParams.toString();
    req.url = rest ? `${forwardedPath}?${rest}` : forwardedPath;
  }

  const handled = await handleApiRequest(req, res);
  if (handled === false) {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'API route not found' }));
  }
}
