import { defineConfig } from 'vitest/config';

// Unit tests for the engine: model, formulas, ops, files. No DOM, no network.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
