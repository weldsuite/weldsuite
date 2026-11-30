import { useLocation } from '@tanstack/react-router'

import { trimTrailingSlashes } from '@/lib/page-path'

/** The current page's path, without a trailing slash (`/weldhost`; `/` at home). */
export function usePathname(): string {
  return useLocation({ select: (location) => trimTrailingSlashes(location.pathname) })
}
