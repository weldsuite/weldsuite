import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Building the DeepFilterNet model takes a few hundred milliseconds,
    // longer under coverage.
    testTimeout: 30_000,
    server: {
      // Its index imports without file extensions, which Node's loader refuses.
      deps: { inline: ['@jitsi/rnnoise-wasm'] },
    },
  },
});
