// Downloads DB-IP's IP to City Lite and IP to ASN Lite databases (CC BY 4.0,
// https://db-ip.com) for the weldsuite image (rust/Dockerfile): WeldPanel's
// collector looks a visitor's address up in the first when no proxy sent geo
// headers, and in the second to tell data centres from people's networks
// (rust/modules/panel/src/collector/geoip.rs). DB-IP publishes new files on
// the first of each month; this takes the month of GEOIP_DATE (YYYY-MM-DD,
// today in UTC without it), or the month before while that one isn't out.
//
//   GEOIP_DATE=2026-11-28 node fetch-geoip.mjs <dir>
//
// Writes <dir>/dbip-city-lite.mmdb, <dir>/dbip-asn-lite.mmdb and <dir>/NOTICE
// (the attribution the licence asks for), dated the first of their month, so the image layer
// only changes when DB-IP publishes a new file.

/* global process, fetch, console, setTimeout */

import { createWriteStream } from 'node:fs'
import { mkdir, open, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGunzip } from 'node:zlib'

const BASE = 'https://download.db-ip.com/free'
// `minBytes`: much less than the database's size (about 125 MB and 10 MB) is
// a broken download.
const DATABASES = [
  { name: 'dbip-city-lite', title: 'IP to City Lite', minBytes: 50 * 1024 * 1024 },
  { name: 'dbip-asn-lite', title: 'IP to ASN Lite', minBytes: 4 * 1024 * 1024 },
]
// The MaxMind DB metadata section starts after this marker, near the end.
const METADATA_MARKER = Buffer.from([0xab, 0xcd, 0xef, ...Buffer.from('MaxMind.com')])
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
async function check(path, { title, minBytes }) {
  const { size } = await stat(path)
  if (size < minBytes) throw new Error(`${path} is ${size} bytes, too small for ${title}`)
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

const notice = (releases) => `IP geolocation by DB-IP (https://db-ip.com)

${DATABASES.map(({ name, title }, index) => `${name}.mmdb is DB-IP's ${title} database, its ${label(releases[index])} release,`).join('\n')}
licensed under the Creative Commons Attribution 4.0 International License
(https://creativecommons.org/licenses/by/4.0/), shipped as published.
WeldPanel's collector looks up the country, region and city of a visitor's
address and the network it belongs to in them; the address is not stored.
`

/** Writes the newest release of `database` to `dir`; the month it is of. */
async function fetchDatabase(dir, database, date) {
  const path = join(dir, `${database.name}.mmdb`)
  const partial = `${path}.partial`
  const tried = []
  for (const month of months(date)) {
    const url = `${BASE}/${database.name}-${label(month)}.mmdb.gz`
    tried.push(label(month))
    if (!(await download(url, partial))) {
      console.warn(`${url} is not published (yet)`)
      continue
    }
    await check(partial, database)
    await rename(partial, path)
    await dateFile(path, month)
    console.log(`${path}: DB-IP ${database.title}, ${label(month)}`)
    return month
  }
  throw new Error(`DB-IP's ${database.title} is published for neither ${tried.join(' nor ')}`)
}

/** Dates `path` the first of `month`. */
async function dateFile(path, [year, month]) {
  const released = new Date(Date.UTC(year, month - 1, 1))
  await utimes(path, released, released)
}

async function main() {
  const dir = process.argv[2]
  if (!dir) throw new Error('usage: node fetch-geoip.mjs <dir>')
  const date = process.env.GEOIP_DATE || new Date().toISOString().slice(0, 10)
  await mkdir(dir, { recursive: true })
  const releases = []
  for (const database of DATABASES) releases.push(await fetchDatabase(dir, database, date))
  await writeFile(join(dir, 'NOTICE'), notice(releases))
  for (const path of [join(dir, 'NOTICE'), dir]) await dateFile(path, releases[0])
}

await main()
