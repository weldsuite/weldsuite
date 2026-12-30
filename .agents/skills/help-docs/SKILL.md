---
name: help-docs
description: >-
  Keep help.weldsuite.eu in sync with platform UI. Use when changing WeldHost
  (or other documented) UI, editing apps/web/docs guides, or when the user asks
  to update help screenshots or product documentation images.
---

# Help docs + UI screenshots

Public help site: `apps/web/docs` → **https://help.weldsuite.eu**

Guide images must be **real screenshots** of production components, not SVG mockups.

## Architecture

| Layer | Path |
| --- | --- |
| Markdoc guides | `apps/web/docs/src/content/**/*.md` (`weldhost/index.md` is `/weldhost`, `weldhost/register-domain.md` is `/weldhost/register-domain`) |
| Screenshot manifest | `apps/web/docs/scripts/screenshots.config.mjs` |
| Capture scripts | `apps/web/docs/scripts/capture-screenshots*.mjs` |
| PNG output | `apps/web/docs/public/images/help/*.png` |
| Preview scenes (WeldHost, onboarding) | `apps/web/platform/app/preview/help-docs/` |
| Fixture data (those scenes) | `apps/web/platform/app/preview/help-docs/fixtures.ts` |
| Module mirrors | `apps/web/platform/src/routes/preview/<module>/` in `PreviewModuleShell` (`app/preview/preview-module-shell.tsx`) |
| Per-module shots + fixtures | `apps/web/docs/scripts/screenshots/<module>.mjs` (helpers in `shot.mjs`) |
| EU runtime config | `apps/web/docs/scripts/eu-config.mjs` |

Preview routes render **real** platform components with stable fixture data (no auth, no backend):

```
/preview/help-docs?scene=domains|dns-list|dns-add|dns-locked|onboarding
/preview/<module>/...   (the module's own pages, e.g. /preview/weldstash/products)
```

Every shot runs in a fresh browser context under **weldsuite.eu's runtime
config** (`eu-config.mjs`, a copy of `https://app.weldsuite.eu/config.json`
without its sign-in settings): the platform hides each feature in
`unavailableFeatures`, so a screenshot never shows what the EU install lacks
(domain purchase, data regions, meeting recordings, …). Refresh that file when
the EU install gains or loses a feature. The API goes to a host that never
resolves; a shot answers the calls its screen makes with Playwright fixtures
(`mockRoutes`, see `mock-api.mjs`).

When UI components change, preview output changes → re-capture PNGs.

## When to run (mandatory)

After **any** change that affects what help docs show, you must update docs **and** regenerate screenshots in the **same task/PR**:

**Platform UI triggers** (non-exhaustive):

- `apps/web/platform/app/weldhost/**`
- `apps/web/platform/app/preview/help-docs/**`
- Shared components used by documented screens

**Docs triggers**:

- `apps/web/docs/src/content/**` (copy, steps, new guides)
- `apps/web/docs/scripts/screenshots.config.mjs` (new image / scene)

## Workflow

### 1. Update copy (if needed)

Edit Markdoc under `apps/web/docs/src/content/`. Reference PNGs only:

```markdown
{% figure src="/images/help/dns-add-record.png" alt="..." caption="..." /%}
```

### 2. Add or adjust preview scenes (if needed)

- New screen → add scene in `help-docs-preview-client.tsx` + fixture data in `fixtures.ts`
- Register PNG in `screenshots.config.mjs`

Use `initialUiState` on shared components (e.g. `DomainDetailContent`) to open the right tab/dialog without duplicating UI.

### 3. Regenerate screenshots

One command (builds platform + docs, starts preview servers, writes PNGs):

```bash
pnpm --filter docs capture-screenshots:all
```

First run on a machine may need Playwright Chromium:

```bash
cd apps/web/docs && pnpm exec playwright install chromium
```

If servers are already running (platform `:3000`, docs `:3010`):

```bash
pnpm --filter docs capture-screenshots
```

### 4. Commit together

Always commit UI/copy changes **with** updated PNGs under `public/images/help/`. Never leave docs pointing at stale images.

After changing a guide's text, also run `pnpm rust:catalogs` and commit `rust/catalogs/help-guides.json`: WeldAgent answers from that export, and Lint fails when it is stale.

## Adding a new screenshot

1. Mount the screen: a child route under `src/routes/preview/<module>/`
   rendering the module's own page component (copy the real route file and
   change its path), inside the module's `route.tsx` that wraps `<Outlet />`
   in `PreviewModuleShell` with the module's layout. Modules with their own
   preview shell (`app/preview/<module>/`) keep it.
2. List the API calls the screen makes (in Git Bash leave out the route's
   leading slash, which MSYS rewrites into a Windows path):

   ```bash
   cd apps/web/docs
   PLATFORM_URL=http://localhost:3000 node scripts/screenshots/discover.mjs weldstash/products draft.png scripts/screenshots/weldstash.mjs
   ```

3. Add the shot to `scripts/screenshots/<module>.mjs`: `moduleShot(file, route,
   readySelector, { mockRoutes: fixtures([...]), steps })`, with fixtures in the
   API's response shapes. File names start with the module (`weldstash-*.png`)
   so `capture-screenshots weldstash` captures just those. Support videos'
   fixtures (`scripts/videos/*.mjs`) can be imported and reused.
4. Capture and **look at the PNG**: a filled, realistic screen, no spinners,
   errors or empty states.
5. Reference `/images/help/<file>.png` in Markdoc (`pnpm --filter docs test`
   fails on a figure whose image doesn't exist)
6. Commit PNG + shot file + copy

Fixture data is fictional and stable: workspace "Acme Studio", user Alex
Morgan, customers on `example.com` / `.org` / `.net`, euro amounts.

## Support videos

Guides can embed a screen recording of the **real** platform UI:

```markdown
{% video src="/videos/help/<name>.mp4" poster="/videos/help/<name>.jpg" title="..." caption="..." /%}
```

| Layer | Path |
| --- | --- |
| Video scripts (fixtures + steps) | `apps/web/docs/scripts/videos/<name>.mjs` |
| Recorder (cursor, captions, 1080p H.264) | `apps/web/docs/scripts/video-director.mjs` |
| API fixtures helper | `apps/web/docs/scripts/mock-api.mjs` |
| Output | `apps/web/docs/public/videos/help/<name>.{mp4,jpg}` |
| Unauthenticated module mirror | `apps/web/platform/src/routes/preview/<module>/` + `app/preview/<module>/` |

How it works: `/preview/<module>/*` mirrors the module's real routes inside
`PreviewModeProvider` (`contexts/preview-mode-context.tsx`). There the app sees
`/<module>/...` paths, navigation stays under `/preview`, and the app-api client
sends a placeholder token instead of a session token, so every API call goes
out and Playwright answers it from the video's fixtures (`mockApi`). Unmatched
calls get a 404, which shell widgets tolerate.

Record (platform dev server running; without names it does every video):

```bash
PLATFORM_URL=http://localhost:3000 pnpm --filter docs record-videos --check   # do the steps still work?
PLATFORM_URL=http://localhost:3000 pnpm --filter docs record-videos <name>
```

It records with Playwright's Chromium, or the installed Google Chrome where
that is missing. `--check` records nothing. It leaves each video's last screen
in `$TMPDIR/weldsuite-help-videos/<name>.jpg`, and for a script that got stuck
also `<name>.yml`: every button and field on that screen by role and name,
which is what a broken step needs. A recording plays in real time, so record at
most three at once (one process each).

The style, the same in every video:

- The app at laptop size (1440x810) and never zoomed, no sound, no presenter.
- Title card first: the app's logo (`app`, a name in `public/images/apps`),
  "How to …" and one line. "That's it" card last.
- One caption per step, in a dark box over the picture. An instruction, not
  something a presenter would say: "Click **New person** at the top right". No
  full stop, names of buttons and fields between `**` exactly as the app spells
  them. The recorder puts it at the top where the bottom would hide a dialog,
  what is being typed or the thing being clicked. For anything else that has to
  stay in sight, such as a bar with buttons at the bottom, call
  `d.keepVisible(...)`.
- Leave cursor and typing speed to the recorder.
- After recording, look at frames of the whole video: captions match what
  happens, no error messages, spinners or empty screens.

Adding a video for another module:

1. Mirror the module's route files under `src/routes/preview/<module>/` (same
   components, `/preview` prefix) with a shell like
   `app/preview/weldmail/preview-weldmail-shell.tsx`.
2. Open the preview in a browser, list the `/api/*` requests it makes, and add
   fixtures for the ones the screen needs (copy shapes from
   `@weldsuite/app-api-client` domain types).
3. Script the steps with the `Director` (`caption`, `click`, `type`, `write`,
   `moveTo`, `pause`),
   prefer `getByRole` / `getByTestId` / placeholders over CSS selectors, and
   give it `intro` / `outro` cards.
4. Record, embed, commit MP4 + poster. The recorder finds the script by itself.

Keep videos short (under a minute), one task per video, and fixture data
fictional (`*.example` / `example.com` addresses).

All videos are recorded again on the 1st of every month. A change that renames
or moves a step in one still updates that video in the same pull request.

## Rules

- **Do not** hand-edit PNGs or use SVG placeholders for UI that exists in the app.
- **Do not** duplicate UI in the docs app — preview routes only.
- **Do not** rely on CI to refresh images; agents and developers regenerate locally.
- Keep fixture data stable (same domain names/records) so diffs reflect UI changes only.
- Preview chrome must include providers the real shell normally supplies:

- `SidebarProvider` (for `SidebarTrigger` in the header)
- `MobileNavProvider` (for `DrawerHost` / agent shortcut inside `ModuleContent`)

See `help-docs-preview-client.tsx`.

## Navigation / URLs

Help URLs must match app catalog links (`help.weldsuite.eu/weldhost`, etc.):

- `/` — home
- `/weldhost` — overview
- `/weldhost/manage-dns-records` — DNS guide

Navigation sidebar: `apps/web/docs/src/lib/navigation.ts`. A new guide needs a link there: `pnpm --filter docs test` fails on a guide missing from the navigation, a link to a guide that does not exist, or a weldsuite.org host in a guide.
