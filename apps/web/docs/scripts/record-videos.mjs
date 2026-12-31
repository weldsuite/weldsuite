/**
 * Record support videos for help.weldsuite.eu docs.
 *
 * Prerequisite: the platform running on PLATFORM_URL (default
 * http://127.0.0.1:3000), e.g. `pnpm --filter platform dev`.
 *
 * Usage:
 *   pnpm --filter docs record-videos                       # all videos
 *   pnpm --filter docs record-videos weldmail-send-email   # one video
 *   pnpm --filter docs record-videos --check               # do the steps still work? Records nothing
 *
 * It records with Playwright's Chromium, or with the installed Google Chrome
 * (in an empty profile) where that isn't there. OUTPUT_DIR records somewhere
 * else than the site's own folder, to try something out.
 */
import { chromium } from '@playwright/test'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { checkVideo, recordVideo, VIDEO_SCALE } from './video-director.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const outputDir = path.resolve(process.env.OUTPUT_DIR ?? path.join(__dirname, '../public/videos/help'))
const videosDir = path.join(__dirname, 'videos')
const workDir = path.join(tmpdir(), 'weldsuite-help-videos')

const env = {
  platformBase: process.env.PLATFORM_URL ?? 'http://127.0.0.1:3000',
}

/** Every file in `videos/` is a video of that name, apart from shared fixtures. */
async function loadVideos(only) {
  const known = readdirSync(videosDir)
    .filter((file) => file.endsWith('.mjs') && !file.endsWith('-fixtures.mjs'))
    .map((file) => path.basename(file, '.mjs'))
  const unknown = only.filter((name) => !known.includes(name))
  if (unknown.length) throw new Error(`No video named ${unknown.join(', ')}. Known: ${known.join(', ')}`)
  const names = only.length ? only : known
  return Promise.all(names.map(async (name) => (await import(`./videos/${name}.mjs`)).default))
}

/** Every video's steps, four at a time. Fails when one of them no longer works. */
async function checkAll(browser, videos) {
  const queue = [...videos]
  let failed = 0
  const worker = async () => {
    for (let video = queue.shift(); video; video = queue.shift()) {
      try {
        await checkVideo(browser, video, env, workDir)
        console.log(`ok      ${video.name}`)
      } catch (err) {
        failed++
        console.log(`FAILED  ${video.name}: ${err.message.split('\n').slice(0, 9).join(' ')}`)
      }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()])
  console.log(`${videos.length - failed} of ${videos.length} work. Their last screens: ${workDir}`)
  if (failed) process.exitCode = 1
}

/**
 * Which browser to start. An empty date field shows its format in the
 * browser's own language, whatever the page asks for. On a Mac that is the
 * system's, and Playwright refuses the option that changes it, so a small
 * launcher adds it.
 */
function browserOptions() {
  const bundled = chromium.executablePath()
  const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  const binary = existsSync(bundled) ? bundled : chrome
  if (process.platform !== 'darwin' || !existsSync(binary)) {
    return { channel: existsSync(bundled) ? undefined : 'chrome' }
  }
  mkdirSync(workDir, { recursive: true })
  const launcher = path.join(workDir, `browser-${process.pid}.sh`)
  writeFileSync(launcher, `#!/bin/sh\nexec "${binary}" "$@" -AppleLanguages "(en-GB)"\n`, { mode: 0o755 })
  return { executablePath: launcher }
}

async function main() {
  const check = process.argv.includes('--check')
  const only = process.argv.slice(2).filter((arg) => arg !== '--check')
  const videos = await loadVideos(only)

  // The DevTools screencast captures in CSS pixels unless the browser itself
  // renders at the higher scale, so force it to get 1080p frames.
  const browser = await chromium.launch({
    ...browserOptions(),
    args: ['--lang=en-GB', `--force-device-scale-factor=${VIDEO_SCALE}`],
  })
  try {
    if (check) return await checkAll(browser, videos)
    for (const video of videos) {
      const started = Date.now()
      const file = await recordVideo(browser, video, env, outputDir, workDir)
      console.log(`Recorded ${path.relative(process.cwd(), file)} in ${((Date.now() - started) / 1000).toFixed(0)}s`)
    }
  } finally {
    await browser.close()
  }
}

try {
  await main()
} catch (err) {
  console.error(err)
  process.exit(1)
}
