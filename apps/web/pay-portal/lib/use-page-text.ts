import { useRouterState } from '@tanstack/react-router'
import { FALLBACK_TEXT, pageTextOf, type PageText } from './i18n'

/**
 * The page's language and text: the deepest route's (a document's own), else
 * the root's (the browser's), else English when no loader has answered.
 */
export function usePageText(): PageText {
  return useRouterState({
    select: (state) => state.matches.reduce<PageText | null>((found, match) => pageTextOf(match.loaderData) ?? found, null) ?? FALLBACK_TEXT,
  })
}
