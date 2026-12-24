import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  // bumps every build so browsers never mix new code with cached map data
  define: { __DATA_VERSION__: JSON.stringify(Date.now().toString(36)) },
  build: { outDir: '../play', emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 4000, assetsInlineLimit: 0 },
  server: { host: true },
});
