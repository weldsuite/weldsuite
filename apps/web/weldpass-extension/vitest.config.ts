import path from 'node:path';
import { defineConfig } from 'vitest/config';

// The unit tests, apart from the extension build in vite.config.ts (whose
// plugins emit the manifest and build the content script). Each test file
// picks jsdom with `@vitest-environment jsdom` when it needs a DOM. No React
// plugin: esbuild compiles the JSX from tsconfig's "jsx": "react-jsx", and the
// plugin would be typed against the extension's own copy of vite rather than
// the one vitest/config's types come from.
export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.mjs'],
    exclude: ['e2e/**', 'node_modules/**'],
  },
});
