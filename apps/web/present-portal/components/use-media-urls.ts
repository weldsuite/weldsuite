import { useCallback, useEffect, useRef, useState } from 'react'
import { driveFileId } from '@/lib/deck'

/**
 * Pictures of a deck as object URLs. Media routes want the bearer token, which
 * an `<image href>` cannot send, so each file is fetched with it and shown from
 * a blob. Files already loaded stay across a refetch of the deck; a picture
 * that has not arrived (or failed) is a grey box. Returns the `resolveSrc` for
 * SlideView.
 */
export function useMediaUrls(ids: readonly string[], load: (fileId: string, signal: AbortSignal) => Promise<Blob>): (src: string) => string | null {
  const cache = useRef(new Map<string, string>())
  const pending = useRef(new Set<string>())
  const [, setVersion] = useState(0)
  const wanted = ids.join('|')

  useEffect(() => {
    const controller = new AbortController()
    for (const id of wanted ? wanted.split('|') : []) {
      if (cache.current.has(id) || pending.current.has(id)) continue
      pending.current.add(id)
      load(id, controller.signal)
        .then((blob) => {
          if (controller.signal.aborted) return
          cache.current.set(id, URL.createObjectURL(blob))
          setVersion((v) => v + 1)
        })
        .catch(() => {
          // The picture stays a grey box.
        })
        .finally(() => pending.current.delete(id))
    }
    return () => controller.abort()
  }, [wanted, load])

  useEffect(() => {
    const urls = cache.current
    return () => {
      for (const url of urls.values()) URL.revokeObjectURL(url)
      urls.clear()
    }
  }, [])

  // Each arrival re-renders the host, which draws the slide again with the new URL.
  return useCallback((src: string) => {
    const id = driveFileId(src)
    return id ? (cache.current.get(id) ?? null) : null
  }, [])
}
