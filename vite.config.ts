import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: 'client',
  build: { outDir: '../dist', emptyOutDir: true, assetsInlineLimit: 0 },
  server: { proxy: { '/ws': { target: 'ws://localhost:8080', ws: true } } },
  test: { root: '.', include: ['tests/unit/**/*.test.ts'] },
});
