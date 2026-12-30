/**
 * Screen-recording helpers for help.weldsuite.eu support videos.
 *
 * The real platform runs in a frame that fills a host page, at the size it has
 * on a laptop all the way through: the picture never zooms. A "director" drives
 * the app like a person would (eased cursor moves, clicks, human-speed typing);
 * the host page draws the cursor, the click ripples, the title cards and the
 * captions, in a dark box over the picture as YouTube shows them. Frames come
 * from the Chrome DevTools screencast (sharp JPEGs at device resolution) and are
 * encoded to an H.264 MP4 with ffmpeg, much crisper than Playwright's built-in
 * VP8 recorder, which blurs small UI text.
 */
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { link, mkdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { euRuntimeConfig } from './eu-config.mjs'

const execFileAsync = promisify(execFile)
const require = createRequire(import.meta.url)
const docsRoot = fileURLToPath(new URL('..', import.meta.url))

export const VIDEO_VIEWPORT = { width: 1440, height: 810 }
export const VIDEO_SCALE = 4 / 3 // 1440x810 CSS px -> 1920x1080 video
const FPS = 30
const HOST_PATH = '/__help-video'

async function resolveFfmpeg() {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH
  try {
    const mod = await import('@ffmpeg-installer/ffmpeg')
    return (mod.default ?? mod).path
  } catch {
    return 'ffmpeg'
  }
}

const svgUrl = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`

/** WeldSuite's wordmark, from the site's own logo component. */
function wordmark() {
  const source = readFileSync(path.join(docsRoot, 'src/components/Logo.tsx'), 'utf8')
  const [svg] = source.match(/<svg[\s\S]*?<\/svg>/)
  return svgUrl(
    svg
      .replace('aria-hidden="true" {...props}', 'xmlns="http://www.w3.org/2000/svg"')
      .replace('className="fill-current"', 'fill="#0f1726"')
      .replaceAll(/className="fill-\[(#[0-9a-f]+)\]"/g, 'fill="$1"'),
  )
}

/** The page the app is filmed in. `app` names a logo in `public/images/apps`. */
function hostPage({ app }) {
  const font = readFileSync(require.resolve('@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'))
  const logo = app ? svgUrl(readFileSync(path.join(docsRoot, `public/images/apps/${app}.svg`))) : null
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Help video</title><style>
  @font-face { font-family: Inter; src: url(data:font/woff2;base64,${font.toString('base64')}) format('woff2'); font-weight: 100 900; }
  * { box-sizing: border-box; margin: 0; }
  body { position: relative; width: 100vw; height: 100vh; overflow: hidden; background: #fff; color: #0f1726; font-family: Inter, sans-serif; }
  #stage { position: absolute; inset: 0; overflow: hidden; }
  #app { display: block; width: 100%; height: 100%; border: 0; }
  /* The app gets every click. */
  #cursor, #card, #caption, .ripple { pointer-events: none; }
  #cursor { position: absolute; left: 0; top: 0; width: 30px; height: 30px; filter: drop-shadow(0 2px 3px rgb(0 0 0 / .35)); }
  .ripple { position: absolute; width: 46px; height: 46px; margin: -23px 0 0 -23px; border-radius: 50%; background: rgb(54 115 237 / .3); border: 2px solid rgb(54 115 237 / .9); animation: ripple .55s ease-out forwards; }
  @keyframes ripple { from { transform: scale(.3); opacity: 1 } to { transform: scale(1.4); opacity: 0 } }
  #caption { position: absolute; bottom: 44px; left: 50%; translate: -50%; width: max-content; max-width: 1000px; padding: 10px 20px 11px; border-radius: 8px; background: rgb(8 8 8 / .8); color: #fff; font-size: 28px; font-weight: 450; line-height: 1.35; text-align: center; text-wrap: balance; transition: opacity .15s ease; }
  /* Above a dialog's title. */
  #caption.top { top: 10px; bottom: auto; }
  #caption.gone { opacity: 0; }
  #caption b { font-weight: 700; }
  #card { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; background: #fff; text-align: center; opacity: 0; transition: opacity .4s ease; }
  #card.visible { opacity: 1; }
  #card .logo { height: 116px; margin-bottom: 40px; }
  #card .logo:not([src]) { display: none; }
  #card .title { font-size: 68px; font-weight: 650; letter-spacing: -.035em; line-height: 1.1; text-wrap: balance; }
  #card .subtitle { margin-top: 20px; font-size: 30px; letter-spacing: -.01em; color: #5b6472; }
  #card .wordmark { position: absolute; bottom: 50px; height: 32px; }
</style></head><body>
  <div id="stage"><iframe id="app" title="WeldSuite"></iframe></div>
  <div id="caption" class="gone"></div>
  <svg id="cursor" viewBox="0 0 24 24"><path d="M4 2.5v17.2l4.6-4.4 2.9 6.6 3-1.3-2.9-6.5h6.4z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>
  <div id="card"><img class="logo" ${logo ? `src="${logo}"` : ''} alt=""><div class="title"></div><div class="subtitle"></div><img class="wordmark" src="${wordmark()}" alt=""></div>
  <script>(${hostScript})()</script>
</body></html>`
}

/** Runs in the host page: draws what the director asks for. */
function hostScript() {
  const byId = (id) => document.getElementById(id)
  const cursor = byId('cursor')
  const caption = byId('caption')
  const overlap = (a, b) =>
    Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
    Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
  const inApp = (selector) =>
    [...byId('app').contentDocument.querySelectorAll(selector)].map((el) => el.getBoundingClientRect())
  /** How much of `rects` the caption hides, in square pixels. */
  const hides = (rects) => {
    const box = caption.getBoundingClientRect()
    return rects.reduce((sum, rect) => sum + overlap(box, rect), 0)
  }
  /** At the bottom, unless it hides less of `rects` at the top. */
  const place = (rects) => {
    caption.classList.remove('top')
    const atBottom = hides(rects)
    caption.classList.add('top')
    caption.classList.toggle('top', hides(rects) < atBottom)
  }
  const card = byId('card')
  window.__video = {
    pointer(type, x, y) {
      cursor.style.transform = `translate(${x - 5}px, ${y - 3}px)`
      if (type !== 'mousedown') return
      const ripple = document.createElement('div')
      ripple.className = 'ripple'
      ripple.style.left = `${x}px`
      ripple.style.top = `${y}px`
      cursor.before(ripple)
      setTimeout(() => ripple.remove(), 600)
    },
    /** Text between ** is bold: the names of buttons and fields. Null hides it. */
    async caption(text, keepVisible = []) {
      if (!caption.classList.contains('gone')) {
        caption.classList.add('gone')
        await new Promise((resolve) => setTimeout(resolve, 160))
      }
      if (!text) return
      const parts = text.split('**').map((part, n) => {
        const node = document.createElement(n % 2 ? 'b' : 'span')
        node.textContent = part
        return node
      })
      caption.replaceChildren(...parts)
      // Clear of an open dialog and its buttons, and of what is being typed.
      const typed = inApp('input:focus, textarea:focus, [contenteditable=true]:focus').map(
        ({ left, right, top, bottom }) => ({ left, right, top, bottom: Math.min(bottom, top + 120) }),
      )
      place([...inApp('[role=dialog], [role=alertdialog]'), ...typed, ...keepVisible])
      caption.classList.remove('gone')
    },
    /** Moves the caption to the other side when it hides what the cursor goes to. */
    uncover(targets) {
      if (!caption.classList.contains('gone') && hides(targets)) place(targets)
    },
    /** Whether a message of the app ("Task created") lies over it. */
    underToast: (target) => inApp('[data-sonner-toast]').some((toast) => overlap(toast, target)),
    card(content, instant) {
      card.style.transition = instant ? 'none' : ''
      card.classList.toggle('visible', Boolean(content))
      if (!content) return
      card.querySelector('.title').textContent = content.title ?? ''
      card.querySelector('.subtitle').textContent = content.subtitle ?? ''
    },
  }
}

/** Runs in the app's frame: tells the host page where the pointer is. */
function pointerInitScript() {
  if (window.parent === window) return
  for (const type of ['mousemove', 'mousedown']) {
    document.addEventListener(type, (e) => window.parent.__video?.pointer(type, e.clientX, e.clientY), true)
  }
}

/**
 * Google Chrome counts its toolbar as part of the window, and the screencast
 * shows only what the window has left. Makes the window as much taller as is
 * missing; Playwright's own Chromium misses nothing.
 */
async function fitWindow(page) {
  const cdp = await page.context().newCDPSession(page)
  const frame = new Promise((resolve) => cdp.once('Page.screencastFrame', resolve))
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 10 })
  const { metadata } = await frame
  await cdp.send('Page.stopScreencast')
  const missing = Math.ceil(VIDEO_VIEWPORT.height - metadata.deviceHeight)
  if (missing > 0) {
    const { windowId, bounds } = await cdp.send('Browser.getWindowForTarget')
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { height: bounds.height + missing } })
  }
  await cdp.detach()
}

/** The width and height in a JPEG's frame header. */
function jpegSize(file) {
  const bytes = readFileSync(file)
  for (let i = 2; i < bytes.length; i += 2 + bytes.readUInt16BE(i + 2)) {
    if (bytes[i + 1] >= 0xc0 && bytes[i + 1] <= 0xc3) {
      return { width: bytes.readUInt16BE(i + 7), height: bytes.readUInt16BE(i + 5) }
    }
  }
  throw new Error(`Not a JPEG: ${file}`)
}

/** Records a CDP screencast into numbered JPEGs with their timestamps. */
class ScreencastRecorder {
  constructor(page, frameDir) {
    this.page = page
    this.frameDir = frameDir
    this.frames = []
    this.pending = []
  }

  async start() {
    await mkdir(this.frameDir, { recursive: true })
    this.cdp = await this.page.context().newCDPSession(this.page)
    this.cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
      const file = path.join(this.frameDir, `f${String(this.frames.length).padStart(6, '0')}.jpg`)
      this.frames.push({ file, timestamp: metadata.timestamp })
      this.pending.push(writeFile(file, Buffer.from(data, 'base64')))
      this.cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
    })
    await this.cdp.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 95,
      maxWidth: Math.round(VIDEO_VIEWPORT.width * VIDEO_SCALE),
      maxHeight: Math.round(VIDEO_VIEWPORT.height * VIDEO_SCALE),
      everyNthFrame: 1,
    })
  }

  async stop() {
    // The screencast only emits on repaint; stamp the final frame so the
    // last pause is held for its real length.
    const endedAt = Date.now() / 1000
    await this.cdp.send('Page.stopScreencast')
    await Promise.all(this.pending)
    return { frames: this.frames, endedAt }
  }
}

async function encodeMp4({ frames, endedAt }, frameDir, outFile, trimStart = 0) {
  const usable = frames.filter((f) => f.timestamp >= trimStart)
  // Keep the frame that was on screen when trimming started.
  const before = frames.findLast((f) => f.timestamp < trimStart)
  if (before) usable.unshift({ ...before, timestamp: trimStart })
  if (usable.length === 0) throw new Error('No frames captured')
  const size = jpegSize(usable[0].file)
  const expected = {
    width: Math.round(VIDEO_VIEWPORT.width * VIDEO_SCALE),
    height: Math.round(VIDEO_VIEWPORT.height * VIDEO_SCALE),
  }
  if (Math.abs(size.width - expected.width) > 2 || Math.abs(size.height - expected.height) > 2) {
    throw new Error(`The recording is ${size.width}x${size.height}, not ${expected.width}x${expected.height}: part of the picture is missing`)
  }

  // The screencast sends a frame when something changes, at any moment. Give
  // every 1/30 second of the video the frame that was on screen then, so the
  // video runs exactly as long as the recording did.
  const stillDir = path.join(frameDir, 'stills')
  await mkdir(stillDir)
  const count = Math.round((endedAt - trimStart) * FPS)
  let shown = 0
  for (let n = 0; n < count; n++) {
    while (usable[shown + 1]?.timestamp <= trimStart + n / FPS) shown++
    await link(usable[shown].file, path.join(stillDir, `${String(n).padStart(6, '0')}.jpg`))
  }

  const ffmpeg = await resolveFfmpeg()
  await execFileAsync(
    ffmpeg,
    [
      '-y',
      '-hide_banner',
      '-loglevel', 'error',
      '-framerate', String(FPS),
      '-i', path.join(stillDir, '%06d.jpg'),
      '-vf', `scale=${expected.width}:${expected.height},format=yuv420p`,
      '-c:v', 'libx264',
      '-preset', 'slow',
      '-crf', '20',
      '-tune', 'stillimage',
      '-movflags', '+faststart',
      outFile,
    ],
    { maxBuffer: 16 * 1024 * 1024 },
  )
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
const easeInOut = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)

/**
 * The API a video script uses. Every action waits a little afterwards so the
 * viewer can follow along; tweak pacing with `pause()`.
 */
export class Director {
  /** `pace` 0 skips every wait that is only there for the viewer. */
  constructor(page, pace = 1) {
    this.page = page
    this.pace = pace
    /** When the caption on screen has been there long enough to read. */
    this.captionRead = 0
    /** What captions stay clear of, next to what the cursor goes to. */
    this.kept = []
    this.at = { x: VIDEO_VIEWPORT.width * 0.6, y: VIDEO_VIEWPORT.height * 0.75 }
  }

  pause(ms = 600) {
    return this.page.waitForTimeout(ms * this.pace)
  }

  /**
   * Full-screen title card. `instant` skips the fade-in (opening frame);
   * `keep` leaves it up (closing card, so the video ends on it).
   */
  async card(content, holdMs = 2000, { instant = false, keep = false } = {}) {
    await this.page.evaluate(([c, i]) => window.__video.card(c, i), [content, instant])
    await this.pause(holdMs)
    if (keep) return
    await this.page.evaluate(() => window.__video.card(null))
    await this.pause(500)
  }

  /**
   * Shows one step as a caption, once the caption before it has been read. The
   * viewer gets `leadMs` to start reading before the cursor moves. Names of
   * buttons and fields go between `**`. It stands at the bottom, or at the top
   * where it would hide a dialog, what was just typed or what the cursor goes to.
   */
  async caption(text, { leadMs = 900 } = {}) {
    await this.captionDone()
    const kept = await this.#keptRects()
    await this.page.evaluate(([t, rects]) => window.__video.caption(t, rects), [text, kept])
    this.captionRead = Date.now() + Math.max(1800, 600 + text.split(' ').length * 280)
    await this.pause(leadMs)
  }

  /** Captions stay clear of these from now on, while they are on screen. */
  keepVisible(...targets) {
    this.kept = targets
  }

  async #keptRects() {
    const shown = await Promise.all(this.kept.map((target) => target.isVisible()))
    // A menu can close between the two calls: it is gone then, not something to wait for.
    const boxes = await Promise.all(
      this.kept.filter((_, n) => shown[n]).map((target) => target.boundingBox({ timeout: 500 }).catch(() => null)),
    )
    return boxes
      .filter(Boolean)
      .map(({ x, y, width, height }) => ({ left: x, top: y, right: x + width, bottom: y + height }))
  }

  /** Until the caption on screen has been read. */
  async captionDone() {
    await this.pause(Math.max(0, this.captionRead - Date.now()))
  }

  async hideCaption() {
    await this.captionDone()
    await this.page.evaluate(() => window.__video.caption(null))
    await this.pause(200)
  }

  async #boxOf(target) {
    await target.waitFor({ state: 'visible' })
    await target.scrollIntoViewIfNeeded()
    const box = await target.boundingBox()
    if (!box) throw new Error(`Cannot move to invisible element: ${target}`)
    return box
  }

  /**
   * Glide to an element: slow at both ends, and longer for a longer way. The
   * cursor stops near the start of a wide target, where its text is; `end`
   * stops it near the end, clear of what gets typed there.
   */
  async moveTo(target, { durationMs, end = false } = {}) {
    const box = await this.#boxOf(target)
    const rect = { left: box.x, right: box.x + box.width, top: box.y, bottom: box.y + box.height }
    await this.page.waitForFunction((b) => !window.__video.underToast(b), rect)
    await this.page.evaluate((rects) => window.__video.uncover(rects), [rect, ...(await this.#keptRects())])
    const inset = Math.min(box.width / 2, end ? 36 : 60)
    const offset = { x: end ? box.width - inset : inset, y: box.height / 2 }
    await this.glide({ x: box.x + offset.x, y: box.y + offset.y }, { durationMs })
    await this.pause(150)
    return offset
  }

  /** Moves the cursor to a place on screen, in the slight arc a hand makes. */
  async glide(to, { durationMs } = {}) {
    const from = this.at
    const bend = { x: (from.y - to.y) * 0.07, y: (to.x - from.x) * 0.07 }
    const duration = this.pace * (durationMs ?? clamp(Math.hypot(to.x - from.x, to.y - from.y) * 1.65, 550, 1300))
    const started = Date.now()
    for (let t = 0; t < 1; ) {
      t = duration ? Math.min(1, (Date.now() - started) / duration) : 1
      const eased = easeInOut(t)
      const arc = Math.sin(Math.PI * eased)
      await this.page.mouse.move(
        from.x + (to.x - from.x) * eased + bend.x * arc,
        from.y + (to.y - from.y) * eased + bend.y * arc,
      )
      await this.pause(8)
    }
    this.at = to
  }

  /**
   * `spot` clicks the place on screen instead of the element, for what lies
   * under a transparent button (the name in a table row that opens a record).
   */
  async click(target, { spot = false, ...opts } = {}) {
    const position = await this.moveTo(target, opts)
    if (spot) await this.page.mouse.click(this.at.x, this.at.y)
    else await target.click({ position })
    await this.pause(400)
    return target
  }

  /** Click into a field and type in it. */
  async type(target, text) {
    await this.click(target, { end: true })
    await this.write(text)
    return target
  }

  /** Type like a person where the text cursor is (≈ 20 chars/s, not one like the other). */
  async write(text) {
    for (const char of text) {
      await this.page.keyboard.type(char)
      await this.pause(45 * (0.5 + Math.random()))
    }
    await this.pause(250)
  }
}

/**
 * The app's frame as the video scripts see it: `getByRole` and the like look
 * inside the app, `mouse` and `keyboard` are the page's.
 */
function appPage(page, frame) {
  return new Proxy(page, {
    get(_, key) {
      const owner = key in frame ? frame : page
      const value = owner[key]
      return typeof value === 'function' ? value.bind(owner) : value
    },
  })
}

/**
 * Record one video. `run(director, page)` performs the scripted steps; the
 * recording starts once `readySelector` is visible so loading spinners are
 * never in the video. Optional `intro` / `outro` title cards bracket it, and
 * the intro card doubles as the poster image. `app` puts that app's logo on
 * the cards. The app runs under weldsuite.eu's own config (`eu-config.mjs`),
 * so a video never shows a feature the EU install lacks.
 */
export async function recordVideo(browser, video, env, outputDir, workDir) {
  const { context, page, frame } = await openVideo(browser, video, env)
  const director = new Director(page)
  await page.mouse.move(director.at.x, director.at.y)
  await mkdir(outputDir, { recursive: true })
  const posterFile = path.join(outputDir, `${video.name}.jpg`)
  if (video.intro) {
    await page.evaluate((c) => window.__video.card(c, true), video.intro)
    await page.waitForTimeout(300)
    await page.screenshot({ path: posterFile, type: 'jpeg', quality: 88 })
  }
  // The shell's last widgets settle behind the card.
  await page.waitForTimeout(1500)

  await fitWindow(page)
  const frameDir = path.join(workDir, video.name)
  await rm(frameDir, { recursive: true, force: true })
  const recorder = new ScreencastRecorder(page, frameDir)
  await recorder.start()
  await page.waitForTimeout(300)
  const trimStart = Date.now() / 1000

  if (video.intro) await director.card(video.intro, 2000, { instant: true })
  await video.run(director, appPage(page, frame))
  await director.hideCaption()
  if (video.outro) await director.card(video.outro, 2200, { keep: true })

  const result = await recorder.stop()
  const outFile = path.join(outputDir, `${video.name}.mp4`)
  await encodeMp4(result, frameDir, outFile, trimStart)
  if (!video.intro) await page.screenshot({ path: posterFile, type: 'jpeg', quality: 88 })
  await context.close()
  await rm(frameDir, { recursive: true, force: true })
  return outFile
}

/** Opens the host page with the app in it, ready for the first step. */
async function openVideo(browser, video, env) {
  const context = await browser.newContext({
    viewport: VIDEO_VIEWPORT,
    deviceScaleFactor: VIDEO_SCALE,
    // As the screenshots: day-first dates, as most of the EU reads them.
    locale: 'en-GB',
    timezoneId: 'Europe/Amsterdam',
    colorScheme: 'light',
    reducedMotion: 'no-preference',
  })
  const { origin } = new URL(env.platformBase)
  await context.route(`${origin}/config.json`, (route) => route.fulfill({ json: euRuntimeConfig }))
  await context.route(`${origin}${HOST_PATH}`, (route) =>
    route.fulfill({ contentType: 'text/html', body: hostPage(video) }),
  )
  await context.addInitScript(pointerInitScript)
  // A step that no longer fits the app fails the video soon.
  context.setDefaultTimeout(10_000)
  const page = await context.newPage()
  if (video.mockRoutes) await video.mockRoutes(page, env)

  await page.goto(`${origin}${HOST_PATH}`)
  const frame = await (await page.$('#app')).contentFrame()
  await frame.goto(video.url(env), { waitUntil: 'load', timeout: 180_000 })
  await frame.waitForSelector(video.readySelector, { state: 'visible', timeout: 180_000 })
  await frame.evaluate(() => document.fonts.ready.then(() => undefined))
  await page.evaluate(() => document.fonts.ready.then(() => undefined))

  return { context, page, frame }
}

/**
 * Runs a video's steps against the app as it is now, without recording and
 * without the waits: does the script still work? Leaves a picture of the last
 * screen in `workDir`, and of a script that got stuck also `<name>.yml`: what
 * is on that screen, by role and name.
 */
export async function checkVideo(browser, video, env, workDir) {
  const { context, page, frame } = await openVideo(browser, video, env)
  await mkdir(workDir, { recursive: true })
  try {
    await video.run(new Director(page, 0), appPage(page, frame))
  } catch (err) {
    await writeFile(path.join(workDir, `${video.name}.yml`), await frame.locator('body').ariaSnapshot())
    throw err
  } finally {
    await page.screenshot({ path: path.join(workDir, `${video.name}.jpg`), type: 'jpeg', quality: 80 })
    await context.close()
  }
}
