# WeldSuite Help (`docs`)

WeldSuite's public help site: setup guides for every module, with real
screenshots and short videos. It runs on the EU install as `help.<domain>`
(the chart's `docs`, image `ghcr.io/weldsuite/weldsuite-docs`), and EU
production also answers on **https://help.weldsuite.org**, the address the
platform, the MCP server and the app stores link to.

TanStack Start on Node, Markdoc guides, Tailwind CSS (from the Tailwind Plus
Syntax template, see `LICENSE.md`).

## Writing a guide

Guides are Markdoc files under `src/content`. The file is the URL:

| File | URL |
| --- | --- |
| `src/content/index.md` | `/` |
| `src/content/weldhost/index.md` | `/weldhost` |
| `src/content/weldhost/register-domain.md` | `/weldhost/register-domain` |

Each starts with `title` and `description` (`metaTitle` when the browser tab
should say something else than the heading). Add the guide to
`src/lib/navigation.ts`. The tags (`callout`, `figure`, `video`,
`quick-links`) are in `src/markdoc/schema.ts`.

`pnpm --filter docs test` checks every guide compiles, is in the navigation,
links only to guides that exist and names no weldsuite.org host (Global's
hosts are retired; show the EU install's).

## Running it

```bash
pnpm --filter docs build    # dist/: the server and the browser's files
pnpm --filter docs start    # node node/server.mjs, on PORT (3000)
pnpm --filter docs dev      # Vite on http://localhost:3010
```

The guides compile at build time (`src/markdoc/plugin.ts`): every page becomes
a chunk with its render tree and table of contents, and the search index of
all pages is the `virtual:docs-search` module. `node/server.mjs` serves
`dist/client` (with byte ranges for the videos) and renders the pages.

The image is the `docs` target of `rust/Dockerfile`, built by
`.github/workflows/rust-images.yml` with the server's on every `main` build.
`vercel.json` only keeps the Global edition's Vercel project from building
this app on every push; it goes when that project is deleted.

## UI screenshots

Guide images are **real screenshots** of the platform's preview scenes; see
[`.agents/skills/help-docs/SKILL.md`](../../../.agents/skills/help-docs/SKILL.md).
Regenerate them after a UI change and commit the PNGs in the same change:

```bash
pnpm --filter docs capture-screenshots:all
```

First-time Playwright setup:

```bash
cd apps/web/docs && pnpm exec playwright install chromium
```
