// The help site's Node server, for its container on Kubernetes (the chart's
// `docs`). `pnpm build` writes dist/: dist/client (the browser's files: the
// app, and public/'s images and videos) and dist/server/server.js (TanStack
// Start's fetch handler, every dependency bundled). This file serves both
// with Node's own http module (./handler.mjs), so the image needs nothing but
// Node and dist/ (distroless).
//
//   node node/server.mjs        PORT (3000), HOST (0.0.0.0)

import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createHandler } from './handler.mjs'

const root = resolve(fileURLToPath(new URL('../dist', import.meta.url)))
const { default: app } = await import(pathToFileURL(join(root, 'server', 'server.js')).href)

const server = createServer(createHandler({ app, client: join(root, 'client') }))

const { PORT = '3000', HOST = '0.0.0.0' } = process.env
const port = Number.parseInt(PORT, 10)
server.listen(port, HOST, () => {
  console.log(`[docs] listening on ${port}`)
})

// Kubernetes sends SIGTERM, then waits terminationGracePeriodSeconds: finish
// the requests in flight, take no new ones.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 10_000).unref()
  })
}
