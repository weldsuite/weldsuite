# Platform SPA (`apps/web/platform`)

The main WeldSuite web app: every module's UI. Read the root `AGENTS.md`
first; this file adds what is specific to the platform.

## It is a Vite SPA, not Next.js

No server components, server actions, `middleware.ts` or server rendering. All
data is fetched in the browser.

- **Routing** is TanStack Router, file-based. `src/routes/` holds thin route
  files, one folder per module (`src/routes/weldcrm/`, …); the components live
  in `app/<module>/`:

  ```tsx
  // src/routes/weldcrm/index.tsx
  import PageComponent from '@/app/weldcrm/page';
  export const Route = createFileRoute('/weldcrm/')({ component: PageComponent });
  ```

- **`src/routeTree.gen.ts` is generated. Never edit it.**
- `@` is the platform root (`@/app/…`, `@/hooks/…`, `@/lib/…`). Env vars are
  `VITE_*`.
- **Boot** (`src/main.tsx` → `src/boot/runtime.tsx`): reads `/config.json`
  first, picks the identity provider from its `auth` block, then imports and
  renders the app. There is no other boot and no build-time switch.
- **Editions**: `lib/edition.ts` says which modules and features this
  deployment offers, from `/config.json`'s `modules` (`ApiModuleId`s,
  `@weldsuite/app-api-client/schemas/runtime-config`) and
  `unavailableFeatures`. Modules the backend doesn't serve are hidden; check
  there before assuming a module or feature exists.

## Auth goes through the facade

Sign-in is OIDC (WeldID or Zitadel, any OIDC provider), and `lib/auth/` is
its only implementation: boot picks it from `/config.json`'s `auth` block, and
until then (or when the block names no provider) nobody is signed in. Use the
facade:

```ts
import { useAuth, useUser, useOrganization, getAuthToken } from '@/lib/auth';
```

Tests that need a signed-in person mock the facade, not a provider library:
`vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/auth')>()), useAuth: () => … }))`.

## Data

- **API calls use the app-api client**: `useAppApi()`
  (`lib/api/use-app-api.ts`). Every path goes to one host, the Rust backend
  (`getAppApiUrl()` in `lib/api/public-env.ts`): the runtime config's
  `apiBaseUrl`, else the SPA's own origin; locally `VITE_APP_API_URL`, else
  `weldsuite serve` on `http://localhost:8080`.
- Query hooks live in `hooks/queries/use-<entity>-queries.ts` (TanStack Query).
  Client state is Jotai; forms are React Hook Form with the Zod resolver.
- Polls mounted on every page (badges, counters) use
  `useIdleAwareRefetchInterval` (`hooks/use-user-idle.ts`), never a plain
  `refetchInterval`.

## UI

Take every generic piece from `@weldsuite/ui`, imported by path. Don't build
dialogs, loaders, empty states, badges, page shells or filters inside a module
folder: add or extend the library component and its story instead.
`components/ui/` only re-exports two library files for old import paths;
don't add to it. Don't import `@radix-ui/*` here (three note dialogs still do,
for positioning the library `Dialog` can't do yet).

Text a library component renders on its own (Back, Cancel, Loading…) comes
from `UiLabelsProvider`, filled in `components/layout/accessibility-bridge.tsx`
from `@weldsuite/i18n`: add a label there, in `en`, `nl`, `es` and `fr`.

| Need | From `@weldsuite/ui/components/…` |
|---|---|
| Confirm before a destructive action | `confirm-dialog` (`ConfirmDialog`) |
| A screen's loading state | `screen-skeleton` (`ScreenSkeleton` and its pieces; see "Every screen has a skeleton") |
| Section or inline loading, a progress message | `page-loader` (`InlineSpinner`, `PageLoader`) |
| Empty list, failed load | `empty-state` (`EmptyState`, `EmptyText`), `error-banner` (`ErrorBanner`, `ErrorState`, `InlineError`) |
| Notice, warning, tip | `info-banner` (`InfoBanner`) |
| Status pill | `soft-badge` (`SoftBadge`), `badge` |
| Stat tiles | `kpi-card` (`KpiGrid`, `KpiCard`); a tile that links: `@/components/kpi-card-link` |
| Page shells | `page-layout` (`DashboardPage`, `DetailPage`, `DetailHeader`, `TabBody`), `settings-layout` (`SettingsPage`, `SettingsSection`, `SettingRow`), `section-card`, `list-detail-layout`, `page-tabs` |
| Lists and detail panels | `list-table`, `entity-detail-panel` |
| Highlight that glides to a list's active item | `glide-indicator` (`GlideIndicator`) |
| Read-only label/value grid | `field-grid` (`FieldGrid`) |
| "All …" filter dropdown | `filter-select` (`FilterSelect`) |
| Number field | `number-input` (`NumberInput`) |
| Icon by name, activity history | `lucide-dynamic-icon`, `audit-timeline` |

New shadcn components go into the library:
`pnpm dlx shadcn@latest add <component> -c packages/design/ui`.

## Every screen has a skeleton

A screen loads in its own shape, never as a spinner. Each screen has a
skeleton built from `@weldsuite/ui/components/screen-skeleton` (`ScreenSkeleton`
at its root, then the pieces that match the page shells: `ToolbarSkeleton`,
`TableSkeleton`, `DashboardPageSkeleton`, `SettingsPageSkeleton`, …):

- It lives in the module's `skeletons.tsx` (`app/<module>/skeletons.tsx`, or
  one per area in a large module), one export per screen.
- It is the screen route's `pendingComponent`, shown while the screen's code
  downloads, **and** what the page renders until its first data arrives
  (`if (isPending) return <XSkeleton />`), so the two look the same.
- Skeleton files are part of the route tree that every page load downloads:
  they import only skeleton pieces (`screen-skeleton`, `skeleton`, `cn` and
  other skeleton files), never page code, query hooks, icons or translations
  (router hooks such as `useMatches` are fine).
- Part of a screen that is already drawn (a list under its real toolbar, a
  tab's body) is wrapped in `<ScreenSkeleton inline>`, so it is still hidden
  from screen readers and announced once.
- Layout routes need none: the router's default
  (`components/route-pending-skeleton.tsx`) renders the opened screen's
  skeleton, under the module header when the whole module is loading, and
  module layouts show `RoutePendingSkeleton` while they check access (a
  layout that pads its content passes the same padding as
  `contentClassName`, like WeldFlow's `FlowModuleSkeleton`). A nested layout
  with its own chrome (a record header with tabs) draws that chrome around
  `MatchedScreenSkeleton`, and so does a gate around a whole screen
  (`JurisdictionGate`, `SecurityGate`, an access boundary) while it waits.
- Spinners remain for what is not a screen's first load: a section or card
  (`InlineSpinner`), dialogs, buttons, "load more", and progress messages
  (`PageLoader` with "Redirecting…").

## App settings live in Settings, nowhere else

An app's settings (its configuration: channels, types, statuses, schedules,
portal, team roles, defaults, …) have exactly one home: the workspace Settings
page for that app, **`/settings/apps/{appCode}`** (shown to people as
`/w/{workspace}/settings/apps/{appCode}`, e.g. `/w/weldsuite/settings/apps/weldcrm`).
When you build a new app or add settings to an existing one:

- **Not inside the app.** No `/{module}/settings` route, no settings tab or
  "Settings" button in the app's own pages, no settings dialog behind a gear
  icon in the app header.
- **Not in the app's sidebar.** No "Settings" group or settings item in the
  module menu (`components/layout/module-sidebar-configs.tsx` or the module's
  own `use-*-sidebar-items` hook). `module-sidebar-configs.test.ts` fails if a
  module menu links to a settings page.
- **In the Settings side nav.** Add the app to `APP_SETTINGS_ITEMS` in
  `app/settings/hooks/use-settings-sidebar-items.tsx` (listed under *Apps* when
  the app is installed) and to the `appSettings` list in
  `components/layout/palette-commands.ts`.
- **Page and route.** The page is `app/settings/apps/{appCode}/page.tsx`, the
  route `src/routes/settings/apps/{appCode}.tsx` (or a folder with
  `index.tsx` when the app has sub-pages). Several areas are tabs on that one
  page, selected with `?tab=` (see `app/settings/apps/weldhr/page.tsx`); keep
  the page inside the settings column (`app/settings/settings-layout-client.tsx`).
- **No redirects.** When moving settings out of an app, delete the old route;
  don't leave a redirect behind. Repoint every link, and every backend that
  sends people back to the page (OAuth and install callbacks, payment returns),
  at the new URL, in TypeScript and Rust.
- A contextual link from the app into its settings is fine ("Set up sales
  tax" on an empty state, "Add an account" in a picker). Before navigating,
  call `sessionStorage.setItem('settings-return-url', pathname)` so the
  Settings back button returns to where the person was.

Settings of one record (a project's settings, a workflow's settings, a
campaign's settings tab) are not app settings and stay with the record. So does
everyday work that only sounds like configuration, such as opening and closing
WeldBooks fiscal periods or the accounts WeldSocial plans posts for
(`/social/accounts`, added by hand, or connected where our app at the network is set up).

## Checks

```bash
pnpm --filter platform lint
pnpm --filter platform test            # Vitest + jsdom
NODE_OPTIONS=--max-old-space-size=12288 pnpm --filter platform type-check
NODE_OPTIONS=--max-old-space-size=8192 pnpm --filter platform build    # Vite build + dist integrity check; ~5.5 GB of heap
```

## E2E (Playwright)

```bash
pnpm --filter platform test:e2e        # all specs; also :ui, :headed, :debug, :report
pnpm --filter platform exec playwright test e2e/specs/<area>/<file>.spec.ts
```

Smoke and WeldFlow run against `rust/deploy/local` with a minted token; the
steps are in `e2e/README.md`. Specs seed through the platform's own API
(`e2e/helpers/workspace-api.ts`). Modules whose helpers in
`e2e/helpers/test-fixtures-client.ts` still call the deleted app-api's
`/test-fixtures` router skip until they are moved over.

The sign-in page is a custom React Hook Form (`#email`, `#password`).
`page.fill()` does not update the form state, so the submit
sends an empty identifier; type per character instead
(`locator.pressSequentially(value, { delay })`).

## Help docs screenshots

Guide images in `apps/web/docs` are screenshots of preview scenes at
`/preview/help-docs?scene=…` (`app/preview/help-docs/`) and of the real
modules mounted under `/preview/<module>/…` (`src/routes/preview/`, in
`app/preview/preview-module-shell.tsx`), answered by fixtures in
`apps/web/docs/scripts/screenshots/<module>.mjs` under weldsuite.eu's runtime
config. When you change a documented screen: update the Markdoc copy in
`apps/web/docs/src/content/`, adjust the scene or fixtures if needed, run
`pnpm --filter docs capture-screenshots:all` and commit the PNGs with the UI
change (skill `help-docs`).
