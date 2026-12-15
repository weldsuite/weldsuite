/**
 * Lists the API calls a preview screen makes, to write its fixtures.
 *
 *   node scripts/screenshots/discover.mjs weldstash/products [out.png] [module-file.mjs]
 *
 * (Leave out the route's leading slash in Git Bash, which rewrites `/x` into a
 * Windows path, or set MSYS_NO_PATHCONV=1.)
 *
 * Opens `/preview<route>` on the platform (PLATFORM_URL, default
 * http://127.0.0.1:3000) under the EU runtime config, prints every request to
 * the preview API with the status it got, and saves a draft screenshot to
 * `out.png` when given. With a module file from this folder, its first shot
 * whose `url` matches the route lends its `mockRoutes`, so you see which calls
 * are still unanswered (404).
 */
import { chromium } from '@playwright/test'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { PREVIEW_API_ORIGIN, euRuntimeConfig } from '../eu-config.mjs'

const [rawRoute = '', out, moduleFile] = process.argv.slice(2)
const route = rawRoute.startsWith('/') ? rawRoute : `/${rawRoute}`
const env = { platformBase: process.env.PLATFORM_URL ?? 'http://127.0.0.1:3000' }
const platformOrigin = new URL(env.platformBase).origin

let mockRoutes = null
if (moduleFile) {
  const shots = (await import(pathToFileURL(path.resolve(moduleFile)).href)).default
  const url = `${env.platformBase}/preview${route}`
  mockRoutes = shots.find((s) => s.url(env) === url)?.mockRoutes ?? shots[0]?.mockRoutes ?? null
}

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1480, height: 960 }, deviceScaleFactor: 1, locale: 'en-GB', timezoneId: 'Europe/Amsterdam' })
await context.route(
  (url) => url.origin === platformOrigin && url.pathname === '/config.json',
  (r) => r.fulfill({ status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(euRuntimeConfig) }),
)
const page = await context.newPage()
if (mockRoutes) await mockRoutes(page, env)

const seen = new Map()
const keyOf = (req) => {
  const url = new URL(req.url())
  return url.origin === PREVIEW_API_ORIGIN ? `${req.method()} ${url.pathname}${url.search}` : null
}
page.on('request', (req) => {
  const key = keyOf(req)
  if (key && !seen.has(key)) seen.set(key, 'pending')
})
page.on('requestfinished', async (req) => {
  const key = keyOf(req)
  if (key) seen.set(key, (await req.response())?.status() ?? 'no response')
})
page.on('requestfailed', (req) => {
  const key = keyOf(req)
  if (key) seen.set(key, 'unanswered')
})
page.on('pageerror', (err) => console.log(`[pageerror] ${err.message}`))

await page.goto(`${env.platformBase}/preview${route}`, { waitUntil: 'load' })
await page.waitForTimeout(Number(process.env.WAIT_MS ?? 6000))
for (const [key, status] of [...seen.entries()].sort()) console.log(`${status}\t${key}`)
if (out) {
  await page.screenshot({ path: out })
  console.log(`Saved ${out}`)
}
await browser.close()
