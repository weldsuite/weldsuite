// Downloads DB-IP's IP to City Lite database (CC BY 4.0, https://db-ip.com)
// for the weldsuite image (rust/Dockerfile): WeldPanel's collector looks a
// visitor's address up in it when no proxy sent geo headers
// (rust/modules/panel/src/collector/geoip.rs). DB-IP publishes a new file on
// the first of each month; this takes the month of GEOIP_DATE (YYYY-MM-DD,
// today in UTC without it), or the month before while that one isn't out.
//
//   GEOIP_DATE=2026-11-28 node fetch-geoip.mjs <dir>
//
// Writes <dir>/dbip-city-lite.mmdb and <dir>/NOTICE (the attribution the
// licence asks for), dated the first of the file's month, so the image layer
// only changes when DB-IP publishes a new file.

/* global process, fetch, console, setTimeout */

import { createWriteStream } from 'node:fs'
import { mkdir, open, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGunzip } from 'node:zlib'

const BASE = 'https://download.db-ip.com/free'
const FILE = 'dbip-city-lite.mmdb'
// The MaxMind DB metadata section starts after this marker, near the end.
const METADATA_MARKER = Buffer.from([0xab, 0xcd, 0xef, ...Buffer.from('MaxMind.com')])
// City Lite is about 125 MB; much less is a broken download.
const MIN_BYTES = 50 * 1024 * 1024
const ATTEMPTS = 4

const label = ([year, month]) => `${year}-${String(month).padStart(2, '0')}`

/** The release months to try: GEOIP_DATE's, then the one before. */
function months(date) {
  const match = /^(\d{4})-(\d{2})/.exec(date)
  if (!match) throw new Error(`GEOIP_DATE is no date: ${date}`)
  const year = Number(match[1])
  const month = Number(match[2])
  return [[year, month], month === 1 ? [year - 1, 12] : [year, month - 1]]
}

/** Downloads and unpacks `url` to `target`; false when it isn't published. */
async function download(url, target) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url)
      if (response.status === 404) return false
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      await pipeline(Readable.fromWeb(response.body), createGunzip(), createWriteStream(target))
      return true
    } catch (error) {
      await rm(target, { force: true })
      if (attempt >= ATTEMPTS) throw new Error(`${url}: ${error.message}`)
      console.warn(`${url}: ${error.message}; trying again`)
      await new Promise((resolve) => setTimeout(resolve, attempt * 5000))
    }
  }
}

/** Fails unless `path` looks like a whole MaxMind DB file. */
async function check(path) {
  const { size } = await stat(path)
  if (size < MIN_BYTES) throw new Error(`${path} is ${size} bytes, too small for City Lite`)
  const length = Math.min(size, 128 * 1024)
  const tail = Buffer.alloc(length)
  const handle = await open(path)
  try {
    await handle.read(tail, 0, length, size - length)
  } finally {
    await handle.close()
  }
  if (tail.lastIndexOf(METADATA_MARKER) < 0) throw new Error(`${path} has no MaxMind DB metadata`)
}

const notice = (release) => `IP geolocation by DB-IP (https://db-ip.com)

${FILE} is DB-IP's IP to City Lite database, its ${release} release,
licensed under the Creative Commons Attribution 4.0 International License
(https://creativecommons.org/licenses/by/4.0/), shipped as published.
WeldPanel's collector looks up the country, region and city of a visitor's
address in it; the address is not stored.
`

async function main() {
  const dir = process.argv[2]
  if (!dir) throw new Error('usage: node fetch-geoip.mjs <dir>')
  const date = process.env.GEOIP_DATE || new Date().toISOString().slice(0, 10)
  await mkdir(dir, { recursive: true })
  const partial = join(dir, `${FILE}.partial`)
  const tried = []
  for (const month of months(date)) {
    const url = `${BASE}/dbip-city-lite-${label(month)}.mmdb.gz`
    tried.push(label(month))
    if (!(await download(url, partial))) {
      console.warn(`${url} is not published (yet)`)
      continue
    }
    await check(partial)
    const path = join(dir, FILE)
    await rename(partial, path)
    await writeFile(join(dir, 'NOTICE'), notice(label(month)))
    const released = new Date(Date.UTC(month[0], month[1] - 1, 1))
    for (const file of [path, join(dir, 'NOTICE'), dir]) await utimes(file, released, released)
    console.log(`${path}: DB-IP IP to City Lite, ${label(month)}`)
    return
  }
  throw new Error(`DB-IP's City Lite is published for neither ${tried.join(' nor ')}`)
}

await main()
