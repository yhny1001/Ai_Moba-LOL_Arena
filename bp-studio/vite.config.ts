import { defineConfig } from 'vite';

export default defineConfig({
  build: { outDir: 'dist', copyPublicDir: false },
  cacheDir: '.cache/vite',
  server: {
    fs: { strict: true, allow: [process.cwd()] },
    // Chrome locks profile files while it runs on Windows.
    watch: { ignored: ['**/.cache/tmp/**', '**/.cache/browsers/**'] },
  },
});
