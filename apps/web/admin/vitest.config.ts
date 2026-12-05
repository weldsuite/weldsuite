/// <reference types="vitest" />
import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globals: false,
    // Components render to static HTML (react-dom/server): node is enough.
    include: ['lib/**/*.test.ts', 'actions/**/*.test.ts', '{app,components}/**/*.test.{ts,tsx}'],
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname),
    },
  },
});
