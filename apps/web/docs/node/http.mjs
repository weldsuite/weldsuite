// The server's request parsing (./server.mjs), apart so tests can run it
// without a build.

// The text files the image build compresses (rust/docker/precompress.mjs).
const COMPRESSIBLE = new Set(['.css', '.html', '.js', '.json', '.map', '.mjs', '.svg', '.txt', '.webmanifest', '.xml'])

/**
 * The precompressed variant to send for a file, from the request's
 * Accept-Encoding: brotli first, then gzip, or null (send the file itself).
 * A coding the browser gives q=0 is refused.
 */
export function encodingFor(acceptEncoding, extension) {
  if (!acceptEncoding || !COMPRESSIBLE.has(extension.toLowerCase())) return null
  const accepted = new Map()
  for (const part of String(acceptEncoding).split(',')) {
    const [name = '', ...params] = part.trim().toLowerCase().split(';')
    const q = params.map((param) => param.trim()).find((param) => param.startsWith('q='))
    accepted.set(name.trim(), q ? Number.parseFloat(q.slice(2)) : 1)
  }
  const takes = (name) => (accepted.get(name) ?? accepted.get('*') ?? 0) > 0
  if (takes('br')) return { name: 'br', suffix: '.br' }
  if (takes('gzip')) return { name: 'gzip', suffix: '.gz' }
  return null
}

/**
 * A path without its trailing slashes (`/weldhost/` is `/weldhost`); `/` stays
 * `/`. A loop, not `/\/+$/`, which backtracks on a long run of slashes. The
 * app's copy is src/lib/page-path.ts.
 */
export function trimTrailingSlashes(path) {
  let end = path.length
  while (end > 1 && path[end - 1] === '/') end--
  return path.slice(0, end)
}

/**
 * The bytes a Range header asks for, as createReadStream's inclusive
 * { start, end }; null for the whole file (no header, several ranges, or one
 * it can't read), or 'unsatisfiable' (416) when it starts past the end.
 */
export function byteRange(header, size) {
  if (typeof header !== 'string') return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match) return null
  const [, from = '', to = ''] = match
  if (from === '' && to === '') return null
  if (from === '') {
    // The last N bytes.
    const length = Number.parseInt(to, 10)
    if (length === 0) return 'unsatisfiable'
    return { start: Math.max(size - length, 0), end: size - 1 }
  }
  const start = Number.parseInt(from, 10)
  if (start >= size) return 'unsatisfiable'
  const end = to === '' ? size - 1 : Math.min(Number.parseInt(to, 10), size - 1)
  if (end < start) return null
  return { start, end }
}
