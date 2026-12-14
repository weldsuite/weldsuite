import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// The bound portal is a Node server only: `pnpm build` (or `build:node`)
// writes dist/, `node node/server.mjs` serves it and passes /public/bound/* to
// the backend. Every dependency is bundled into dist/server, so the image
// needs no node_modules (distroless, like the pay portal).
export default defineConfig(({ command }) => ({
  server: {
    port: 3034,
    // In dev the link domain's tracking routes (clicks, opens, one-click
    // unsubscribe, web view, images) go to the backend, as node/server.mjs does.
    proxy: {
      '/public/bound/': { target: process.env.BOUND_PORTAL_BACKEND_URL || 'http://localhost:8080', xfwd: true },
    },
  },
  resolve: {
    alias: [{ find: '@', replacement: here('.') }],
  },
  // The server build bundles every dependency. The dev server leaves them to
  // Node: its module runner can't evaluate CommonJS (react) inlined.
  environments: { ssr: { resolve: { noExternal: command === 'build' ? true : [] } } },
  plugins: [tailwindcss(), tanstackStart(), viteReact()],
}))
