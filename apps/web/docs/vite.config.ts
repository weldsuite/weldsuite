import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

import { markdocPages } from './src/markdoc/plugin.ts'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// The help site is a Node server (no static host, no Workers build): `pnpm
// build` writes dist/, `node node/server.mjs` serves it. Every dependency is
// bundled into dist/server, so the image needs no node_modules (distroless,
// like the portals). The guides are Markdoc files under src/content, compiled
// at build time by ./src/markdoc/plugin.ts.
export default defineConfig(({ command }) => ({
  server: {
    port: 3010,
  },
  resolve: {
    alias: [{ find: '@', replacement: here('./src') }],
  },
  environments: {
    ssr: {
      resolve: {
        // The build bundles every dependency. The dev server leaves them to
        // Node (its module runner can't evaluate CommonJS such as react),
        // except Algolia's autocomplete, whose ESM build is only behind the
        // "module" field: Node would load its UMD build without named exports.
        noExternal: command === 'build' ? true : [/^@algolia\/autocomplete-/],
      },
    },
  },
  plugins: [
    markdocPages({ contentDir: here('./src/content') }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
  ],
}))
