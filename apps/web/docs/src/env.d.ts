/// <reference types="vite/client" />

// The search index of every page (src/markdoc/plugin.ts).
declare module 'virtual:docs-search' {
  import { type SearchOptions } from 'flexsearch'

  export type Result = {
    url: string
    title: string
    pageTitle?: string
    /** The start of the text under the heading. */
    snippet?: string
  }

  export function search(query: string, options?: SearchOptions): Array<Result>
}

// Every page's title and description, by URL (src/markdoc/plugin.ts).
declare module 'virtual:docs-pages' {
  export const pages: Record<string, { title?: string; description?: string }>
}
