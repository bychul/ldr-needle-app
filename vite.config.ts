import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { readdirSync } from 'node:fs'
import { viteSingleFile } from 'vite-plugin-singlefile'

// `npm run build` → dist/ (PWA, offline via service worker)
// `npm run build:single` → dist-single/index.html (one self-contained file for previews)
/** Writes precache.json (all emitted files + public files, with a build id) for the offline service worker. */
function precacheList(): Plugin {
  return {
    name: 'precache-list',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const pub = readdirSync('public').filter((f) => f !== 'sw.js');
      const files = [...new Set(['index.html', 'anonymize.html', ...Object.keys(bundle), ...pub])].filter((f) => f !== 'precache.json').sort();
      const build = Date.now().toString(36);
      this.emitFile({ type: 'asset', fileName: 'precache.json', source: JSON.stringify({ build, files }) });
    },
  };
}

const BUILD_TIME = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') + ' KST'

export default defineConfig(({ mode }) => ({
  base: './',
  define: { __BUILD_TIME__: JSON.stringify(BUILD_TIME) },
  plugins: [react(), ...(mode === 'single' ? [viteSingleFile()] : [precacheList()])],
  // anonymize.html: VariSeed PDF anonymizer for seed ordering (separate page, same offline cache).
  build: mode === 'single' ? { outDir: 'dist-single', copyPublicDir: false } : { rollupOptions: { input: { main: 'index.html', anonymize: 'anonymize.html' } } },
  test: { include: ['src/**/*.test.ts'] },
}))
