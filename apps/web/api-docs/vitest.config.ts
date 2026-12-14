import { fileURLToPath } from 'node:url'
import mdx from '@mdx-js/rollup'
import { defineConfig, type ViteUserConfig } from 'vitest/config'

import { mdxOptions } from './src/mdx/options.mjs'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// Node. The MDX plugin compiles the pages as the build does, so the content
// tests import them the way the site does.
export default defineConfig({
  resolve: {
    alias: [{ find: '@', replacement: here('./src') }],
  },
  // Vitest types its plugins with its own copy of Vite, the plugin with
  // Rollup's: the same shape, two declarations.
  plugins: [
    mdx(mdxOptions({ providerImportSource: here('./src/mdx/components.ts') })),
  ] as unknown as ViteUserConfig['plugins'],
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
})
