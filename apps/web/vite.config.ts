import { defineWebViteConfig } from '@rexezuge/tooling/vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import type { Plugin } from 'vite';
import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { inlineFaviconInto } from './inlineFavicon.ts';

const publicDir = path.resolve(import.meta.dirname, 'public');

/**
 * Inline the favicon into the shell, so the embedded `SPA_HTML` needs no second request (and no asset route) for it.
 * A missing source fails the build rather than shipping the SPA without an icon.
 */
function faviconInlinePlugin(): Plugin {
  const source: string = path.join(publicDir, 'favicon.svg');
  return {
    name: 'favicon-inline',
    transformIndexHtml(html) {
      if (!existsSync(source)) {
        throw new Error(`favicon-inline: ${source} is missing; the SPA would ship without an icon.`);
      }
      return inlineFaviconInto(html, readFileSync(source, 'utf8'));
    },
  };
}

/**
 * The SPA build. The plugin list, the dev proxy and the shell-embedding step (which writes
 * `apps/api/src/generated/spa-shell.ts` for the worker to serve) come from `@rexezuge/tooling`.
 */
const config = defineWebViteConfig({
  plugins: [react(), tailwindcss(), faviconInlinePlugin()],
  proxy: {
    '/api': { target: 'http://localhost:8787', changeOrigin: true },
    // Every call the SPA makes is under `/user`. `origin: true` rewrites `Origin` (and `Referer`) to the worker's, so a local
    // mutation passes the worker's origin guard; it is dev-only and refused for a non-loopback target.
    '/user': { target: 'http://localhost:8787', changeOrigin: true, origin: true },
  },
  spaShell: {
    path: 'apps/api/src/generated/spa-shell.ts',
    root: new URL('../../', import.meta.url),
    distIndex: new URL('dist/index.html', import.meta.url),
  },
});

export default {
  ...config,
  /**
   * Terser, with the two drops. Minifier choice and drop policy are this repo's: `drop_console` because every signed-in
   * operator downloads the bundle, `drop_debugger` because a leftover `debugger` is a production hang for whoever opens
   * devtools on the deployed app.
   */
  build: {
    ...config.build,
    minify: 'terser',
    terserOptions: {
      compress: {
        drop_console: true,
        drop_debugger: true,
      },
    },
  },
};
