# E2E test suite

Playwright specs for the platform: every route loads (`specs/smoke/`), and each module's own flows (`specs/<module>/`).

Test data goes through the platform's own API, as the signed-in test user (`helpers/workspace-api.ts`). There is no test-only route in the backend.

## What runs today

- **Smoke and WeldFlow** run against a local backend.
- **Specs of other modules that need test data skip.** Their helpers in `helpers/test-fixtures-client.ts` still call the `/test-fixtures` router of the deleted TypeScript backend, and `isTestFixturesConfigured()` is false. To bring one back, add its create and delete calls to `workspace-api.ts` and gate its spec on `canSeed()`.
- **No workflow runs the suite**, so a red run blocks nothing.

## Run it against the local stack

Needs Docker and Node. `rust/deploy/local/README.md` has the images to pull or build (`WELDSUITE_IMAGE`, `PORTAL_IMAGE`).

```bash
cd rust/deploy/local
node mint-token.mjs
docker compose -f compose.yaml -f compose.e2e.yaml up -d

cd ../../../apps/web/platform
cat > .env.test <<EOF   # replaces an existing .env.test
BASE_URL=http://localhost:8080
TEST_API_URL=http://localhost:8080
TEST_FIXTURES_TOKEN=local-e2e-token
TEST_ACCESS_TOKEN=$(cat ../../../rust/deploy/local/.local/admin-token.txt)
EOF
pnpm exec playwright test --project=chromium specs/smoke specs/weldflow
```

This tests the platform inside the image. `auth.setup.ts` stores the minted token as the browser's session, so the sign-in screens are not covered. It then installs the workspace's apps and makes a WeldBooks company, which are left in place; specs delete the projects and tasks they make.

The whiteboard spec skips here: boards need the collab-rooms service, which the stack doesn't run.

## Run it against another install

Leave out `TEST_ACCESS_TOKEN` and set `TEST_USER_EMAIL` and `TEST_USER_PASSWORD`: `auth.setup.ts` then signs in through the login form. `.env.test.example` lists every variable. With `TEST_API_URL` set, the setup installs every app and may make a company there, so use a workspace that exists only for tests.

With `BASE_URL` unset or `http://localhost:3000`, Playwright starts `pnpm dev` itself.

```bash
pnpm test:e2e           # full suite
pnpm test:e2e:ui        # Playwright UI mode
pnpm test:e2e:headed    # visible browser
```

## Email addresses in specs

Sign-in goes through the install's OIDC provider (WeldID or Zitadel). A spec that signs up verifies the address with a code, so point it at a test install that accepts a fixed code for `@example.com` addresses and set it as `TEST_SIGNUP_CODE`: no inbox is needed, and `example.com` bounces any real mail. `onboarding.spec.ts` is the only spec that signs up, and it skips without `TEST_SIGNUP_CODE`. No spec reads an email today.

## What the suite covers

| Group | Files | Description |
|---|---:|---|
| `specs/smoke/` | 15 | Every authenticated URL the platform serves (219 routes) loads, sidebar renders, no console errors. |
| `specs/<module>/*.spec.ts` | 21 | Per-module interaction specs: sub-page loads, action buttons trigger navigation, primary CTAs visible. |
| `specs/<module>/<entity>-crud.spec.ts` | 7 | Seed → assert → delete CRUD specs for companies, people, leads, lists, pipelines, projects, tasks. |
| `specs/<module>/*-form.spec.ts` | 4 | Form field contracts (stable `id="..."` selectors pinned) for announcements, news, customers, settings/business. |
| `specs/navigation.spec.ts`, `header-toggles.spec.ts`, `drawers.spec.ts`, `breadcrumbs.spec.ts`, `command-palette.spec.ts`, `redirects.spec.ts` | 6 | Cross-cutting interactions: sidebar nav, notifications drawer, calendar/agent toggles, cmdk, legacy URL backwards-compat. |
| `specs/unauth/*` | 2 | Runs in the `chromium-unauth` Playwright project (no saved session); covers `/auth/*` pages + the full new-user signup → onboarding wizard → workspace provisioning → dashboard flow (`onboarding.spec.ts`). |

The auto-applied `consoleErrors` fixture (`e2e/fixtures.ts`) fails any spec that emits an unexpected `console.error` or `pageerror`, so the smoke suite alone catches a huge class of regressions.

## Page objects

- `AppShellPage`, sidebar entries by `data-testid="app-nav-<key>"`.
- `EntityGridPage`, the shared `<EntityGrid />` wrapper: `root()`, `createButton()`, `searchInput()`, `rows()`, `rowById(id)`, `waitForReady()`, `search(term)`.

## `data-testid` conventions

Every shared surface that specs need to target has a stable `data-testid`:

```
app-sidebar                            → the fixed left rail
app-nav-<key>                          → each sidebar entry
                                         (home, crm, projects, helpdesk,
                                          mail, task, host, appstore)

entity-grid                            → root of <EntityGrid />
entity-grid-create-btn                 → primary New <entity> button
entity-grid-search                     → search input
entity-grid-row                        → each body row (also data-entity-id)

notifications-bell                     → header notifications toggle
notifications-panel                    → the slide-in panel root
notifications-unread-badge             → red dot when unread

calendar-toggle                        → header calendar toggle
calendar-today-badge                   → red dot when events today
calendar-drawer                        → the slide-in calendar drawer root

weldagent-toggle                       → header WeldAgent toggle
weldagent-drawer                       → the lazy-loaded WeldAgent panel root

tickets-create-btn                     → welddesk tickets list "+" button
welddrive-new-folder-btn               → welddrive "New Folder" button
settings-roles-create-btn              → settings/roles "Create Role" button

cmdk-input                             → global search input

page-header-action-<slug>              → every EntityPageHeader ActionButton
                                         (slug from explicit testId: prop,                                           locale-stable, NOT derived from label)
```

If you add a new primary CTA to a page that ships with E2E coverage, give it a `data-testid`, keeps the spec's selector stable across translations + Tailwind class drift.
