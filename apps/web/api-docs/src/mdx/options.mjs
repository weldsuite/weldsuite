import { recmaPlugins } from './recma.mjs'
import { rehypePlugins } from './rehype.mjs'
import { remarkPlugins } from './remark.mjs'

/**
 * The MDX compiler's options, for the build (vite.config.ts) and the tests.
 * `providerImportSource` is the module whose `useMDXComponents` gives every
 * page its components (./components.ts).
 *
 * @param {{ providerImportSource: string }} options
 */
export function mdxOptions({ providerImportSource }) {
  return { remarkPlugins, rehypePlugins, recmaPlugins, providerImportSource }
}
