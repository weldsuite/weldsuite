/// <reference types="vite/client" />
/// <reference types="mdx" />

// The search index of every page (src/mdx/search.ts).
declare module 'virtual:api-docs-search' {
  import { type SearchOptions } from 'flexsearch'

  export type Result = {
    url: string
    title: string
    pageTitle?: string
  }

  export function search(query: string, options?: SearchOptions): Array<Result>
}

// Every page's title and description, by URL (src/mdx/search.ts).
declare module 'virtual:api-docs-pages' {
  export const pages: Record<string, { title?: string; description?: string }>
}
