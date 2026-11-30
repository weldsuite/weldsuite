import { useLocation } from '@tanstack/react-router'

/** The current page's path, without a trailing slash (`/weldhost`; `/` at home). */
export function usePathname(): string {
  return useLocation({
    select: (location) =>
      location.pathname.length > 1
        ? location.pathname.replace(/\/+$/, '')
        : location.pathname,
  })
}
