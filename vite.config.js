import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { handleApiRequest } from './server/api.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function alrymApiPlugin() {
  const attach = (server) => {
    server.middlewares.use(async (req, res, next) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath.startsWith('/api/')) {
        const handled = await handleApiRequest(req, res);
        if (handled !== false) return;
      }
      if (urlPath === '/admin' || urlPath === '/admin/') {
        req.url = '/admin.html';
      }
      next();
    });
  };
  return {
    name: 'alrym-api-and-admin-route',
    configureServer: attach,
    configurePreviewServer: attach
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), alrymApiPlugin()],
  build: {
    sourcemap: false,
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'index.html'),
        admin: path.resolve(__dirname, 'admin.html')
      }
    }
  }
});
