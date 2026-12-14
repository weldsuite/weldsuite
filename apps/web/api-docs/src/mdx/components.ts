import { type MDXComponents } from 'mdx/types'

import * as mdxComponents from '@/components/mdx'

// Every page's components (vite.config.ts names this module as MDX's
// provider): the headings, code groups, notes, properties and the version
// switches the pages use without importing them.
export function useMDXComponents(components?: MDXComponents): MDXComponents {
  return {
    ...components,
    ...mdxComponents,
  }
}
