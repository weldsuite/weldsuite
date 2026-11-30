import { fileURLToPath } from 'node:url'
import { defineConfig, type ViteUserConfig } from 'vitest/config'

import { markdocPages } from './src/markdoc/plugin.ts'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// Node by default; the app's own tests (tests/app.test.tsx) run in jsdom.
// The Markdoc plugin compiles the guides as the build does.
export default defineConfig({
  resolve: {
    alias: [{ find: '@', replacement: here('./src') }],
  },
  // Vitest types its plugins with its own copy of Vite, the plugin with the
  // app's: the same version, two declarations.
  plugins: [markdocPages({ contentDir: here('./src/content') })] as unknown as ViteUserConfig['plugins'],
  test: {
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['src/**', 'node/**'],
      exclude: ['src/routeTree.gen.ts', 'src/content/**'],
    },
  },
})
