import { Link } from '@tanstack/react-router'

import { trimTrailingSlashes } from '@/lib/page-path'

type DocLinkProps = Omit<React.ComponentPropsWithRef<'a'>, 'href'> & {
  href: string
}

/**
 * A link on the site: another page of the docs navigates in the app (the
 * router's Link, with its hash); anything else (another site, mailto:, a
 * file under public/, a heading on this page) is a plain link.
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
      <Link to="/" hash={hash} {...props}>
        {children}
      </Link>
    )
  }
  return (
    <Link to="/$" params={{ _splat: splat }} hash={hash} {...props}>
      {children}
    </Link>
  )
}
