# WeldSuite Help (`docs`)

WeldSuite's public help site: setup guides for every module, with real
screenshots and short videos. It runs on the EU install as `help.<domain>`
(the chart's `docs`, image `ghcr.io/weldsuite/weldsuite-docs`): EU
production's is **https://help.weldsuite.eu**, the address the platform, the
MCP server and the app stores link to. Global's old address,
https://help.weldsuite.org, still answers.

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

WeldAgent answers how-to questions from these guides: `pnpm rust:catalogs`
exports their text to `rust/catalogs/help-guides.json`, which the server
embeds. Run it after changing a guide and commit the JSON with it; Lint fails
when the export is stale.

## Updates from pull requests

`.github/workflows/help-center.yml` reads every pull request and comments when
it makes a help page wrong: a renamed label, or, with the AI part on, any
change a user notices. After the merge, the update joins the open "help center
updates" pull request; merging that one publishes it. Where a page needs a new
screenshot it holds `{% screenshot shows="…" /%}`, which shows nothing on the
site: replace it with a `figure`. The agent is in `scripts/help-agent`; try it
on any change, without AI:

```bash
mkdir -p .help-center
jq -n --arg from "$(git merge-base origin/main HEAD)" --arg to "$(git rev-parse HEAD)" \
  '{ number: 1, title: "Try", body: "", $from, $to }' > .help-center/pull.json
node apps/web/docs/scripts/help-agent/agent.mjs draft
cat .help-center/comment.md
```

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

`/robots.txt`, `/sitemap.xml` and `/llms.txt` (an index of every guide for
AI assistants, https://llmstxt.org) are server routes. `src/lib/site-files.ts`
says what they list, the pages of `src/lib/navigation.ts`, and
`@weldsuite/site-files` (shared with the API docs) builds them with URLs on
the host that was asked, so one image serves help.weldsuite.eu and every
self-hosted help.<domain>.

The image is the `docs` target of `rust/Dockerfile`, built by
`.github/workflows/rust-images.yml` with the server's on every `main` build.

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
