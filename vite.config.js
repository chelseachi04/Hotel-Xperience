import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * Injects the built static asset list and deterministic cache version
 * into dist/sw.js after Vite finishes bundling.
 */
function pwaServiceWorkerPlugin() {
  return {
    name: 'hx-pwa-service-worker',
    apply: 'build',
    closeBundle() {
      const distDir = path.resolve(process.cwd(), 'dist');
      const swPath = path.join(distDir, 'sw.js');
      if (!fs.existsSync(swPath)) return;

      const assetsDir = path.join(distDir, 'assets');
      const precacheUrls = [];

      if (fs.existsSync(assetsDir)) {
        const files = fs.readdirSync(assetsDir);
        for (const file of files) {
          if (!file.endsWith('.map')) {
            precacheUrls.push(`/assets/${file}`);
          }
        }
      }

      const swTemplate = fs.readFileSync(swPath, 'utf8');
      const hash = createHash('sha256')
        .update(precacheUrls.join('|') + '|' + Date.now().toString())
        .digest('hex')
        .slice(0, 12);

      const finalSw = swTemplate
        .replace("'__HX_CACHE_VERSION__'", JSON.stringify(hash))
        .replace(
          '/* __HX_PRECACHE_ASSETS_START__ */ [] /* __HX_PRECACHE_ASSETS_END__ */',
          JSON.stringify(precacheUrls, null, 2)
        );

      fs.writeFileSync(swPath, finalSw, 'utf8');
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), pwaServiceWorkerPlugin()],
});
