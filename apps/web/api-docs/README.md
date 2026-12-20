# WeldSuite API docs (`api-docs`)

The public reference of WeldSuite's External API (`/v1`, `wsk_` keys): one
page per resource, with its model, endpoints, scopes and examples, at
`docs.<domain>` (https://docs.weldsuite.eu): the chart's `apiDocs`, image
`ghcr.io/weldsuite/weldsuite-api-docs` (`--target api-docs` of
`rust/Dockerfile`), released with the server's. A page goes live with the
`main` build that carries it.

TanStack Start on Node, MDX pages, Tailwind CSS (from the Tailwind Plus
Protocol template, see `LICENSE.md`). The help site (`apps/web/docs`) is
built the same way.

## Writing a page

Pages are MDX files under `src/content`. The file is the URL:

| File | URL |
| --- | --- |
| `src/content/index.mdx` | `/` |
| `src/content/people.mdx` | `/people` |

A page starts with its title and description for the browser tab and search
engines (without them, the tab shows the page's `#` heading):

```mdx
export const metadata = {
  title: 'People',
  description: 'The people endpoints: manage CRM contacts programmatically.',
}

# People
```

Add the page to `src/lib/navigation.ts`. The components a page uses without
importing them (`Note`, `Row`, `Col`, `Properties`, `Property`, `CodeGroup`,
`Button`, the version switches) are in `src/components/mdx.tsx`. Each `##`
heading is a section in the side navigation; annotate it to show the
endpoint, e.g. `## Create a person {{ tag: 'POST', label: '/v1/people' }}`.

The WeldBooks pages are generated: edit `scripts/generate-weldbooks-mdx.mjs`
and run `node scripts/generate-weldbooks-mdx.mjs`.

`pnpm --filter api-docs test` checks every page compiles with a title, is in
the navigation, links only to pages that exist and gives search the anchors
its headings have.

## Running it

```bash
pnpm --filter api-docs dev      # Vite on http://localhost:3009
pnpm --filter api-docs build    # dist/: the server and the browser's files
pnpm --filter api-docs start    # node node/server.mjs, on PORT (3000)
```

The pages compile at build time (`src/mdx/options.mjs`: code highlighting,
heading ids, each page's `sections` and `heading`): every page is a chunk of
its own, and the search index of all pages is the `virtual:api-docs-search`
module (`src/mdx/search.ts`), loaded when the search opens.
`/robots.txt`, `/sitemap.xml` and `/llms.txt` (an index of every page for AI
assistants, https://llmstxt.org) are server routes. `src/lib/site-files.ts`
says what they list, the pages of `src/lib/navigation.ts`, and
`@weldsuite/site-files` (shared with the help site) builds them with URLs on
the host that was asked. llms.txt describes each page with its
`metadata.description`, or else the first sentence under its `#` heading.
`node/server.mjs` serves `dist/client` and renders the pages; every
dependency is bundled into `dist/server`, so a container needs only Node and
`dist/`.
