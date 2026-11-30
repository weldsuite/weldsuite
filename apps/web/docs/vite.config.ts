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
export default defineConfig({
  server: {
    port: 3010,
  },
  resolve: {
    alias: [{ find: '@', replacement: here('./src') }],
  },
  environments: { ssr: { resolve: { noExternal: true } } },
  plugins: [
    markdocPages({ contentDir: here('./src/content') }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
  ],
})
