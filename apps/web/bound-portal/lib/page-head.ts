import { brandColor, brandCss } from './brand'
import type { RecipientPage } from './contract'
import type { PortalStrings } from './i18n'
import type { LoadedPage } from './server-fns'

/**
 * The <head> of a recipient page: its title, and the workspace's colour as the
 * browser's theme colour and as the page's primary colour (a <style> that
 * TanStack Start stamps with the response's CSP nonce).
 */
export function recipientHead(loaded: LoadedPage | undefined, title: (t: PortalStrings, page: RecipientPage) => string) {
  if (!loaded) return {}
  const { result, strings: t } = loaded
  if (!result.ok) return { meta: [{ title: result.reason === 'not_found' ? t.invalid.title : t.error.title }] }
  const color = brandColor(result.data.workspace.color)
  const css = brandCss(color)
  return {
    meta: [{ title: title(t, result.data) }, ...(color ? [{ name: 'theme-color', content: color }] : [])],
    ...(css ? { styles: [{ children: css }] } : {}),
  }
}
