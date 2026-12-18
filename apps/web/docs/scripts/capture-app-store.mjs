/**
 * Capture the App Store's images: three or four real screens per app, filled
 * with the made-up company in `app-store/company.mjs` (Velvoort Cycles).
 *
 * Prerequisite: the platform running (`pnpm --filter platform dev`), whose
 * `/preview/*` routes mount the real screens without a session.
 *
 * Usage:
 *   pnpm --filter docs capture-app-store                 # every app
 *   pnpm --filter docs capture-app-store weldcrm welddesk  # just those apps
 *   pnpm --filter docs capture-app-store weldcrm/3         # just one image
 *   PLATFORM_URL=http://127.0.0.1:5173 pnpm --filter docs capture-app-store weldcrm
 *
 * Each app's shots are the default export of `app-store/<app code>.mjs`
 * (`appShot(...)` entries). Image `n` of app `code` is written to
 * `apps/web/platform/public/assets/app-store/<code>/<n>.webp`, 1920 × 1200 (8:5, the
 * App Store gallery's frame), and listed in the app's `screenshots` in
 * `packages/core/permissions/src/app-store.ts`.
 *
 * The screens run under weldsuite.eu's runtime config (`eu-config.mjs`), as
 * the help screenshots do. A screen's API calls that no fixture answers are
 * printed after its file name, so a missing fixture is easy to spot.
 */
import { chromium } from '@playwright/test'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { euRuntimeConfig, PREVIEW_API_ORIGIN } from './eu-config.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const shotsDir = path.resolve(__dirname, 'app-store')
const outputRoot = path.resolve(__dirname, '../../platform/public/assets/app-store')

/** The screen is laid out at this size, then written at OUTPUT (same 8:5). */
const VIEWPORT = { width: 1280, height: 800 }
const OUTPUT = { width: 1920, height: 1200 }
const WEBP_QUALITY = 0.86

const env = { platformBase: process.env.PLATFORM_URL ?? 'http://127.0.0.1:3000' }

/**
 * Calls the shell around every screen makes (badges, chat, the agent panel,
 * credits). They fail quietly and show nothing in the picture, so they are
 * left out of the "no fixture" report unless APP_STORE_DEBUG is set.
 */
const SHELL_CALLS = new Set([
  'GET /api/dashboard/sidebar-badges',
  'GET /api/chat-activity/unread-count',
  'GET /api/appstore/can-manage-apps',
  'GET /api/app-catalog/beta',
  'GET /api/credits/balance',
  'GET /api/my-role',
  'GET /api/onboarding/available-apps',
  'GET /api/channels',
  'GET /api/chat-dm',
  'GET /api/chat-sections',
  'GET /api/chat-entity-channels/summary',
  'GET /api/chat-drafts',
  'GET /api/chat-directories/channels',
  'GET /api/weldagent/conversations',
  'GET /api/feature-flags',
  'GET /api/calendar-events/range',
  'GET /api/calendars',
  'GET /api/team-members/me',
  'GET /api/user-preferences',
  'GET /api/lists',
])
const reportShellCalls = Boolean(process.env.APP_STORE_DEBUG)
// `code` for all of an app's images, `code/n` for one of them.
const only = process.argv.slice(2).map((arg) => {
  const [code, n] = arg.split('/')
  return { code, n: n ? Number(n) : null }
})

/** Every `app-store/<app code>.mjs` (not the shared helpers), in name order. */
async function loadShots() {
  const files = (await readdir(shotsDir)).filter((f) => f.endsWith('.mjs') && !['company.mjs', 'shot.mjs'].includes(f)).sort((a, b) => a.localeCompare(b))
  const shots = []
  for (const file of files) {
    const code = file.replace(/\.mjs$/, '')
    const wanted = only.filter((o) => o.code === code)
    if (only.length && wanted.length === 0) continue
    const mod = await import(pathToFileURL(path.join(shotsDir, file)).href)
    for (const shot of mod.default) {
      if (shot.app !== code) throw new Error(`${file}: shot ${shot.n} says app ${shot.app}`)
      if (wanted.length && !wanted.some((o) => o.n === null || o.n === shot.n)) continue
      shots.push(shot)
    }
  }
  return shots
}

async function waitForServer(url, attempts = 90) {
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, { redirect: 'follow' })
      if (res.ok) return
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 1000))
  }
  throw new Error(`Server not reachable at ${url}`)
}

async function openShot(browser, shot) {
  const context = await browser.newContext({
    viewport: shot.viewport ?? VIEWPORT,
    deviceScaleFactor: 2,
    locale: 'en-GB',
    timezoneId: 'Europe/Amsterdam',
    colorScheme: 'light',
  })
  const platformOrigin = new URL(env.platformBase).origin
  await context.route(
    (url) => url.origin === platformOrigin && url.pathname === '/config.json',
    (route) =>
      route.fulfill({ status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(euRuntimeConfig) }),
  )
  const page = await context.newPage()
  const unanswered = new Set()
  page.on('response', (response) => {
    const url = new URL(response.url())
    if (url.origin === PREVIEW_API_ORIGIN && response.status() === 404) {
      unanswered.add(`${response.request().method()} ${url.pathname}`)
    }
  })
  if (shot.mockRoutes) await shot.mockRoutes(page, env)
  return { context, page, unanswered }
}

/** Scale the 2× PNG down to OUTPUT and encode it as WebP, in the browser (no image library needed). */
async function toWebp(page, png) {
  const dataUrl = await page.evaluate(
    async ({ src, width, height, quality }) => {
      const img = new Image()
      img.src = src
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(img, 0, 0, width, height)
      return canvas.toDataURL('image/webp', quality)
    },
    { src: `data:image/png;base64,${png.toString('base64')}`, ...OUTPUT, quality: WEBP_QUALITY },
  )
  return Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64')
}

/** Capture one picture; the error when it fails, else null. */
async function captureShot(browser, encoder, shot, name) {
  const { context, page, unanswered } = await openShot(browser, shot)
  try {
    await page.goto(shot.url(env), { waitUntil: shot.waitUntil ?? 'load' })
    await page.waitForSelector(shot.readySelector ?? shot.selector, { timeout: 60_000, state: 'visible' })
    if (shot.steps) await shot.steps(page)
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(shot.settle ?? 900)
    const png = await page.locator(shot.selector).first().screenshot({ animations: 'disabled' })
    const outDir = path.join(outputRoot, shot.app)
    await mkdir(outDir, { recursive: true })
    await writeFile(path.join(outDir, `${shot.n}.webp`), await toWebp(encoder, png))
    // A shot that shows one of the shell's own areas (chat, calendar) answers those calls itself.
    const missing = [...unanswered].filter((call) => reportShellCalls || !SHELL_CALLS.has(call))
    const note = missing.length ? `  (no fixture: ${missing.join(', ')})` : ''
    console.log(`Captured ${name}${note}`)
    return null
  } catch (err) {
    return err
  } finally {
    await context.close()
  }
}

export async function captureAppStore() {
  const shots = await loadShots()
  if (shots.length === 0) throw new Error(only.length ? `No App Store shots for ${process.argv.slice(2).join(', ')}` : 'No App Store shots')

  await waitForServer(`${env.platformBase}/`)
  // Playwright's own Chromium, or the installed Google Chrome when that isn't downloaded.
  const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }))
  const encoder = await (await browser.newContext()).newPage()

  const failed = []
  for (const shot of shots) {
    const name = `${shot.app}/${shot.n}.webp`
    // A second try: the dev server reloads now and then (a new route file),
    // which loses the page halfway through a capture.
    let error = null
    for (let attempt = 1; attempt <= 2; attempt++) {
      error = await captureShot(browser, encoder, shot, name)
      if (!error) break
      console.error(`${attempt === 1 ? 'Retrying' : 'Failed'} ${name}: ${error.message}`)
    }
    if (error) failed.push(name)
  }

  await browser.close()
  console.log(`App Store images saved to ${outputRoot}`)
  if (failed.length) throw new Error(`${failed.length} image(s) failed: ${failed.join(', ')}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await captureAppStore()
  } catch (err) {
    console.error(err)
    process.exit(1)
  }
}
