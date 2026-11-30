import { defineConfig } from 'vitest/config';

// Unit tests for the schemas. No DOM, no network.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
