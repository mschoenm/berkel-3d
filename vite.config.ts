import { defineConfig } from 'vitest/config';

export default defineConfig({
  // GitHub Pages serves the site from a subpath.
  base: './',
  build: { chunkSizeWarningLimit: 900 },
  test: { include: ['tests/**/*.test.ts'] },
});
