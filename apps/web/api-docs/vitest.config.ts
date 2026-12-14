import mdx from '@mdx-js/rollup'
import { fileURLToPath } from 'node:url'
import { defineConfig, type ViteUserConfig } from 'vitest/config'

import { mdxOptions } from './src/mdx/options.mjs'
import { searchIndex } from './src/mdx/search.ts'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// Node by default; the app's own tests (tests/app.test.tsx) run in jsdom.
// The MDX plugin compiles the pages as the build does, so the tests import
// them the way the site does, and the search plugin serves the same index.
export default defineConfig({
  resolve: {
    alias: [{ find: '@', replacement: here('./src') }],
  },
  // Vitest types its plugins with its own copy of Vite, the plugins with
  // Rollup's and the app's: the same shape, two declarations.
  plugins: [
    searchIndex({ contentDir: here('./src/content') }),
    mdx(mdxOptions({ providerImportSource: here('./src/mdx/components.ts') })),
  ] as unknown as ViteUserConfig['plugins'],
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
