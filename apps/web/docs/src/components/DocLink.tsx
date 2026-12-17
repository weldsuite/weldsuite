import { Link } from '@tanstack/react-router'

import { trimTrailingSlashes } from '@/lib/page-path'

const EXACT = { exact: true, includeHash: false } as const

type DocLinkProps = Omit<React.ComponentPropsWithoutRef<'a'>, 'href'> & {
  href: string
}

/**
 * A link from a page: another help page navigates in the app (the router's
 * Link); anything else (another site, mailto:, a file under public/, a
 * heading on this page) is a plain link.
 *
 * The router marks a link to the current page (`aria-current="page"`); only
 * the page itself counts, not the pages under it.
 */
export function DocLink({ href, children, ...props }: DocLinkProps) {
  const [path = '', hash] = href.split('#', 2)
  const isPage =
    path.startsWith('/') &&
    !path.startsWith('//') &&
    !/\.[a-z0-9]+$/i.test(path) &&
    !path.includes('?')

  if (!isPage) {
    return (
      <a href={href} {...props}>
        {children}
      </a>
    )
  }
  const splat = trimTrailingSlashes(path).replace(/^\/+/, '')
  if (splat === '') {
    return (
      <Link to="/" hash={hash} activeOptions={EXACT} {...props}>
        {children}
      </Link>
    )
  }
  return (
    <Link to="/$" params={{ _splat: splat }} hash={hash} activeOptions={EXACT} {...props}>
      {children}
    </Link>
  )
}
