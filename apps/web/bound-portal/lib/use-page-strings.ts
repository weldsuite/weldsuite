import { useRouterState } from '@tanstack/react-router'
import { boundPortal as english } from '@weldsuite/i18n/locales/en/bound-portal'
import { DEFAULT_LOCALE, localeOfLoaderData, type Locale, type PortalStrings } from './i18n'

function stringsOf(data: unknown): PortalStrings | null {
  if (typeof data !== 'object' || data === null || !('strings' in data)) return null
  const { strings } = data
  return typeof strings === 'object' && strings !== null && 'notFound' in strings ? (strings as PortalStrings) : null
}

/** The page's language: the deepest route's (the workspace's own), else the browser's. */
export function usePageLocale(): Locale {
  return useRouterState({
    select: (state) => state.matches.reduce<Locale | null>((found, match) => localeOfLoaderData(match.loaderData) ?? found, null) ?? DEFAULT_LOCALE,
  })
}

/**
 * The strings of the deepest route that has them. English, bundled for this
 * one purpose, only when no loader got as far as the server (an error before
 * the page loaded).
 */
export function usePageStrings(): PortalStrings {
  return useRouterState({
    select: (state) => state.matches.reduce<PortalStrings | null>((found, match) => stringsOf(match.loaderData) ?? found, null) ?? english,
  })
}
