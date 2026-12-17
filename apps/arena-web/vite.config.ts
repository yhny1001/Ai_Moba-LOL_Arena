import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The root dev launcher invokes Vite directly. Refresh the offline edition for both serve and build.
execFileSync(process.execPath, ['--conditions=development', '--import', 'tsx',
  fileURLToPath(new URL('./scripts/sync-spectator-catalog.ts', import.meta.url))]);

export default defineConfig({
  plugins: [react()],
  server: { host: '127.0.0.1' },
  optimizeDeps: { include: ['react', 'react-dom', 'react/jsx-runtime', 'react-dom/client', 'three'] },
  build: {
    rollupOptions: {
      output: {
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          if (id.endsWith('/data/catalog-snapshot.ts')) return 'champion-catalog';
          if (id.includes('/packages/protocol/')) return 'arena-protocol';
          if (id.includes('/packages/voxkit/')) return 'arena-voxkit';
          if (id.endsWith('/views/MatchBroadcastView.tsx')) return 'broadcast';
          if (id.endsWith('/views/DraftStudioView.tsx') || id.endsWith('/views/ScrimEvolutionLabView.tsx')) return 'studio';
          if (id.includes('/node_modules/zod/')) return 'zod';
          if (id.includes('/three/build/three.core')) return 'three-core';
          if (id.includes('/three/build/three.module')) return 'three-webgl';
        },
      },
    },
  },
});
