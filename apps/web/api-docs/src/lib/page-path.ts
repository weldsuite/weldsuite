/**
 * The URL of a page, from its file under src/content: `index.mdx` is `/`,
 * `people.mdx` is `/people`, and a folder's `weldbooks/index.mdx` would be
 * `/weldbooks`. Shared by the search index (src/mdx/search.ts) and the page
 * loader (./pages.ts), so both agree on every URL.
 */
export function pagePath(file: string): string {
  const path = `/${file.replaceAll('\\', '/').replace(/^\/+/, '')}`
    .replace(/\.mdx$/, '')
    .replace(/\/index$/, '')
  return path === '' ? '/' : path
}

/**
 * A path without its trailing slashes (`/people/` is `/people`); `/` stays
 * `/`. A loop, not `/\/+$/`, which backtracks on a long run of slashes.
 */
export function trimTrailingSlashes(path: string): string {
  let end = path.length
  while (end > 1 && path[end - 1] === '/') end--
  return path.slice(0, end)
}
