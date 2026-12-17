import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// A Node server for the portal's container on Kubernetes (ADR FE-017).
// `pnpm build` (or `build:node`, which the image runs) writes it to dist/ with
// every dependency bundled, so the image needs no node_modules;
// `node node/server.mjs` serves it, calls the Rust backend over HTTP
// (lib/server/runtime.ts) and tunnels the meeting chat socket (/ws/chat/meet_*).
export default defineConfig(({ command }) => ({
  server: {
    port: 3036,
    // The meeting chat socket, as node/server.mjs tunnels it in the container.
    proxy: {
      '/ws/chat': { target: process.env.MEET_PORTAL_BACKEND_URL ?? 'http://localhost:8080', ws: true, changeOrigin: true },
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
