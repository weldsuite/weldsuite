import { defineConfig } from 'vitest/config';

// Unit tests for the form definition, answers and logic. No DOM, no network.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
