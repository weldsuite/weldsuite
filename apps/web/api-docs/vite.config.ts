import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import mdx from '@mdx-js/rollup'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

import { mdxOptions } from './src/mdx/options.mjs'
import { searchIndex } from './src/mdx/search.ts'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// The API docs are a Node server, like the help site (apps/web/docs): `pnpm
// build` writes dist/, `node node/server.mjs` serves it. Every dependency is
// bundled into dist/server, so the image needs no node_modules. The pages are
// MDX files under src/content, compiled at build time (src/mdx/options.mjs);
// `virtual:api-docs-search` is the search index of all of them.
export default defineConfig({
  server: {
    port: 3009,
  },
  resolve: {
    alias: [{ find: '@', replacement: here('./src') }],
  },
  environments: { ssr: { resolve: { noExternal: true } } },
  plugins: [
    searchIndex({ contentDir: here('./src/content') }),
    { enforce: 'pre', ...mdx(mdxOptions({ providerImportSource: here('./src/mdx/components.ts') })) },
    tailwindcss(),
    tanstackStart(),
    viteReact({ include: /\.(mdx|js|jsx|ts|tsx)$/ }),
  ],
})
