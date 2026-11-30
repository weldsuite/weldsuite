/// <reference types="vite/client" />

// The search index of every page (src/markdoc/plugin.ts).
declare module 'virtual:docs-search' {
  import { type SearchOptions } from 'flexsearch'

  export type Result = {
    url: string
    title: string
    pageTitle?: string
  }

  export function search(query: string, options?: SearchOptions): Array<Result>
}
