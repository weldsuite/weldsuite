/**
 * The URL of a page, from its file under src/content: `index.md` is `/`, a
 * section's `weldhost/index.md` is `/weldhost`, and `weldhost/register-domain.md`
 * is `/weldhost/register-domain`. Shared by the Markdoc plugin (search) and
 * the page loader (routes), so both agree on every URL.
 */
export function pagePath(file: string): string {
  const path = `/${file.replaceAll('\\', '/').replace(/^\/+/, '')}`
    .replace(/\.md$/, '')
    .replace(/\/index$/, '')
  return path === '' ? '/' : path
}
