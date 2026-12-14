import { Suspense } from 'react'

import { usePageContent } from '@/lib/pages'

function Content({ path }: Readonly<{ path: string }>) {
  const Page = usePageContent(path)
  return <Page />
}

/**
 * A page's MDX (its article and feedback footer come from the `wrapper` in
 * src/components/mdx.tsx). The route's loader has fetched the page's chunk,
 * so this renders at once; only the browser's first render, which hydrates
 * the server's HTML before the chunk is in, waits here, showing that HTML.
 */
export function PageContent({ path }: Readonly<{ path: string }>) {
  return (
    <Suspense fallback={null}>
      <Content path={path} />
    </Suspense>
  )
}
