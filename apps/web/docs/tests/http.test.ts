import { describe, expect, it } from 'vitest'

import { byteRange, encodingFor, trimTrailingSlashes } from '../node/http.mjs'
import { trimTrailingSlashes as trimInApp } from '../src/lib/page-path'

describe('trimTrailingSlashes', () => {
  it('drops trailing slashes and keeps the root', () => {
    for (const trim of [trimTrailingSlashes, trimInApp]) {
      expect(trim('/weldhost/')).toBe('/weldhost')
      expect(trim('/weldhost///')).toBe('/weldhost')
      expect(trim('/weldhost')).toBe('/weldhost')
      expect(trim('/')).toBe('/')
      expect(trim('///')).toBe('/')
    }
  })
})

describe('encodingFor', () => {
  it('prefers brotli, then gzip, for text files', () => {
    expect(encodingFor('gzip, deflate, br', '.js')).toEqual({ name: 'br', suffix: '.br' })
    expect(encodingFor('gzip', '.css')).toEqual({ name: 'gzip', suffix: '.gz' })
    expect(encodingFor('br;q=0, gzip', '.html')).toEqual({ name: 'gzip', suffix: '.gz' })
  })

  it('sends images, videos and unencoded requests as they are', () => {
    expect(encodingFor('br, gzip', '.png')).toBeNull()
    expect(encodingFor('br, gzip', '.mp4')).toBeNull()
    expect(encodingFor(undefined, '.js')).toBeNull()
    expect(encodingFor('identity', '.js')).toBeNull()
  })
})

describe('byteRange', () => {
  it('reads one range of a file', () => {
    expect(byteRange('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 })
    expect(byteRange('bytes=900-', 1000)).toEqual({ start: 900, end: 999 })
    expect(byteRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 })
    expect(byteRange('bytes=500-5000', 1000)).toEqual({ start: 500, end: 999 })
  })

  it('sends the whole file for no range or one it does not handle', () => {
    expect(byteRange(undefined, 1000)).toBeNull()
    expect(byteRange('bytes=0-1, 5-6', 1000)).toBeNull()
    expect(byteRange('items=0-1', 1000)).toBeNull()
    expect(byteRange('bytes=9-3', 1000)).toBeNull()
  })

  it('refuses a range past the end', () => {
    expect(byteRange('bytes=1000-', 1000)).toBe('unsatisfiable')
    expect(byteRange('bytes=-0', 1000)).toBe('unsatisfiable')
  })
})
