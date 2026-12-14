import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { formsEmbed } from './vite-plugins/forms-embed'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// A Node server for the portal's container on Kubernetes (ADR FE-017).
// `pnpm build` (or `build:node`, which the image runs) writes it to dist/ with
// every dependency bundled, so the image needs no node_modules;
// `node node/server.mjs` serves it. The server routes call the Rust backend
// over HTTP (lib/server/runtime.ts).
export default defineConfig(({ command }) => ({
  server: {
    port: 3025,
  },
  resolve: {
    alias: [{ find: '@', replacement: here('.') }],
  },
  // The server build bundles every dependency. The dev server leaves them to
  // Node: its module runner can't evaluate CommonJS (react) inlined.
  environments: { ssr: { resolve: { noExternal: command === 'build' ? true : [] } } },
  plugins: [
    tailwindcss(),
    // /embed.js: the SDK, bundled from packages/sdk/forms-embed into a string.
    formsEmbed(),
    tanstackStart(),
    viteReact(),
  ],
}))
