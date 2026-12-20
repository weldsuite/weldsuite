---
name: weldsuite-app
description: Building WeldSuite apps, iframe apps that run inside the WeldSuite platform. Use when working on a project with a weldapp.json manifest, when using @weldsuite/app-sdk, when interacting with WeldSuite app storage (collections / KV), or when deploying with the weld CLI. Covers the manifest schema, the host bridge lifecycle, the SDK API, storage endpoints, scopes, and the deploy/publish flow.
---

# Building WeldSuite apps

A WeldSuite app is a static web bundle (usually Vite + React) that the WeldSuite platform renders in a **sandboxed iframe**. The platform (host) gives the app a themed shell, the current user and the platform design tokens over a postMessage bridge, and **performs the app's API calls for it** with the member's own session, so no credential ever enters the iframe. The app talks to the WeldSuite external API (`/v1/*`) through the SDK, most importantly to its own per-app storage (document collections + key-value store).

Everything below is what you need to build, wire, and ship one.

## 1. The manifest, `weldapp.json`

Lives at the project root. Validated by the CLI on deploy and again server-side. Field by field:

| Field | Type | Required | Rules / meaning |
| --- | --- | --- | --- |
| `code` | string | yes | Permanent app identity. 3–50 chars, `^[a-z][a-z0-9-]*$` (lowercase letters, digits, dashes, starts with a letter). Never change after `weld app create`. |
| `name` | string | yes | Display name, 1–100 chars. |
| `description` | string | no | Up to 2000 chars. Shown in the app store. |
| `icon` | string | no | A Lucide icon name (`"Puzzle"`, max 50 chars), an image in the bundle (`"icon.svg"`: png, jpg, webp or svg, at most 512 KB; in a Vite app put it in `public/`), or a logo URL. A bundle image is checked on deploy and shown in the sidebar and the App Store; a square one with some padding looks best. |
| `category` | string | no | Store category, max 50 chars. |
| `version` | string | yes | Strict semver `\d+.\d+.\d+` (e.g. `1.2.0`), max 20 chars. **Bump before every deploy.** |
| `entrypoint` | string | no | Bundle entry HTML, defaults to `index.html`. Max 255 chars. |
| `scopes` | string[] | no (default `[]`) | API scopes the app needs beyond its own storage. Format `resource:action`, `resource:*`, or `*`. Max 50. See §5. |
| `collections` | array | no | Document-storage collections the app uses. Each: `name` (`^[a-z][a-z0-9_-]*$`, 1–100 chars, required) + optional `description` (≤500). Max 50. Declare every collection referenced in code. |
| `navigation` | array | no | **Module sidebar items.** The platform renders the same sidebar chrome as first-party apps — you declare items only, you do not build a sidebar UI. Each: `id` (kebab/snake, ≤50), `label` (≤100), `path` (app-relative, `/` or `/products`), optional `icon` (Lucide name), optional `permission` (`object:action`), optional `group` (defaults to “General”). Max 50. Host URL is `/apps/{code}{path}`; the host sends `init.path` and `route` events so your app can switch views. |
| `agentTools` | array | no | Tools the app exposes to WeldAgent (AI). Each: `name` (snake_case, ≤64), `description` (1–1000), optional `parameters` (JSON Schema object), and `action`: `{ type: 'storage.list' \| 'storage.create' \| 'storage.update' \| 'storage.delete' \| 'api.request', collection?, method?, path? }`. `collection` for `storage.*` actions; `method` + `path` for `api.request`. Max 50. |
| `customFields` | array | no | Custom fields the app needs on workspace records. Each: `entityType` (`company`, `person`, `opportunity`, `conversation`, `task`, `project` or `employee`), `slug` (snake_case, ≤100), `name` (1–100), `fieldType` (`text`, `textarea`, `number`, `date`, `boolean`, `single_select`, `multi_select`, `url`, `email`, `phone`, `currency`, `rating`), optional `description` (≤500), `options` (`[{ label, value, color? }]`, required for the select types), `required`, `group` and `sortOrder`. Max 50. The admin approves them with the install (or an update that adds some); a field the workspace already has, or deleted, is left as it is. Read and write the values through the record's `customFields`. |
| `pricing` | object | no | `{ type: 'free' \| 'subscription', monthlyPrice?: 0–10000, currency?: 3-letter code }`. |
| `websiteUrl` | string | no | Public https URL shown on the store listing. |
| `privacyUrl` | string | no | Privacy policy URL shown on the store listing. |
| `screenshots` | string[] | no | Up to 8 public screenshot URLs. |
| `webhookUrl` | string | no | HTTPS endpoint that receives `app.installed` / `app.uninstalled`. |
| `mobile` | boolean | no | Reserved, v1 renders on the web platform only. |

Example:

```json
{
  "code": "expense-notes",
  "name": "Expense Notes",
  "description": "Attach quick expense notes to your workspace.",
  "version": "1.1.0",
  "icon": "Receipt",
  "scopes": ["crm:read"],
  "navigation": [
    { "id": "home", "label": "Home", "path": "/", "icon": "LayoutDashboard" },
    { "id": "notes", "label": "Notes", "path": "/notes", "icon": "StickyNote" }
  ],
  "collections": [
    { "name": "notes", "description": "Expense notes" }
  ]
}
```

The canonical schema is `userAppManifestSchema` in the WeldSuite monorepo (`packages/app-api-client/src/schemas/user-apps.ts`); the CLI ships an identical copy for offline validation.

## 2. Bridge lifecycle (host ↔ app postMessage protocol)

The SDK implements this, you rarely touch raw messages, but knowing the lifecycle explains behaviour:

1. **App boots** inside the sandboxed iframe and posts `{ type: 'weldapp:ready' }` to `window.parent`.
2. **Host replies** with `{ type: 'weldapp:init', payload: { appCode, theme: 'light' | 'dark', locale, path, protocol: 2, token: null, designTokens, surface: 'page' | 'modal', modal?, user: { id, name, imageUrl } } }`. `path` is the app-relative section from the platform URL (`/` or `/products`).
3. **Requests**: the app sends `{ type: 'weldapp:request', id, method, payload? }` with `method` one of `fetch` (API call performed by the host), `navigate`, `toast`, `setBreadcrumbs`, `setDirty`, `confirm`, `openModal`, `closeModal`; the host answers `{ type: 'weldapp:response', id, ok, payload?, error?: { message } }`.
4. **Push events**: the host sends `{ type: 'weldapp:event', event: 'theme' | 'locale' | 'route' | 'designTokens', payload: { value } }` when the platform theme, locale, sidebar section or palette changes.
5. **Notifications** (no reply): the SDK posts `{ type: 'weldapp:notify', event: 'mounted' }` after the first render and `event: 'shortcut'` for unhandled Cmd/Ctrl+K / Cmd/Ctrl+J.

Consequences:

- `connect()` **fails outside WeldSuite** unless you opt into **local preview** (`localDev: true`, `?weldLocal=1`, or `window.__WELD_LOCAL_DEV__`). Bare local mode never activates while iframed — production host security is unchanged.
- Bare local preview: mock user/theme/locale, in-memory `records`/`kv`, no-op `toast`/`navigate`, banner “Local preview — not connected to WeldSuite”. Other `/v1/*` calls error with `local_preview`.
- **Local shell:** `weld app dev` opens a WeldSuite-like shell with the real postMessage bridge (`init.localPreview`) and in-memory storage. Also registers `/apps/{code}` for the real platform (`--tunnel` when hosted).
- There is no token in the iframe: `WeldApi` sends each call to the host, which uses the member's session and (for community apps) the install's granted scopes. Older hosts fall back to a short-lived `wsat_` token the SDK manages. Never handle tokens yourself.
- Request bodies must be strings (JSON), Blobs, bytes or `URLSearchParams` (no streams / FormData).
- UI request timeout is 15s; proxied API calls 60s; `confirm` / `openModal` wait for the user.
- Use `bridge.setBreadcrumbs` / `useWeldBreadcrumbs`, `useWeldDirty`, `bridge.confirm` and `bridge.openModal` instead of in-iframe equivalents: the platform renders them natively (full-page backdrop, header crumbs, leave guard).

## 3. Using @weldsuite/app-sdk

Install: `npm install @weldsuite/app-sdk`. Two entry points: core (`@weldsuite/app-sdk`) and React (`@weldsuite/app-sdk/react`).

### React (recommended)

```tsx
// main.tsx, the provider performs the handshake; the gate waits for it.
import { WeldAppProvider, WeldAppGate } from '@weldsuite/app-sdk/react';

createRoot(rootElement).render(
  <WeldAppProvider localDev={import.meta.env.DEV}>
    <WeldAppGate fallback={<p>Connecting…</p>}>
      <App />
    </WeldAppGate>
  </WeldAppProvider>,
);
```

```tsx
// Anywhere below the provider:
import { useWeldApp, useWeldApi, useCollection } from '@weldsuite/app-sdk/react';

const { app, theme, locale, user, bridge, status, error } = useWeldApp();
const api = useWeldApi();                       // bound WeldApi client (also on useWeldApp().api)
const notes = useCollection<Note>('notes');     // typed storage accessor (no query lib attached)
```

Theme awareness pattern:

```tsx
useEffect(() => {
  document.documentElement.dataset.theme = theme; // CSS switches on :root[data-theme='dark']
}, [theme]);
```

### Core (no framework)

```ts
import { createWeldApp } from '@weldsuite/app-sdk';

const { bridge, api } = createWeldApp();
const init = await bridge.connect();
bridge.on('theme', (value) => applyTheme(value));
await bridge.navigate('/crm/contacts');     // navigate the platform shell
await bridge.toast('Saved', 'success');     // 'default' | 'success' | 'error' | 'warning'
```

### Storage CRUD

```ts
const notes = api.records<Note>('notes');
const page = await notes.list({ limit: 50, cursor, filter: { pinned: true } });
// page = { data: AppRecord<Note>[], pagination: { totalCount, hasMore, cursor } }
const created = await notes.create({ text: 'hello', pinned: false });
const one = await notes.get(created.id);
await notes.update(created.id, { text: 'hello', pinned: true }); // REPLACES the document, send all fields
await notes.remove(created.id);

await api.kv.set('settings', { compact: true });
const settings = await api.kv.get<{ compact: boolean }>('settings'); // null when missing
await api.kv.delete('settings');
```

### Any other API

```ts
const contacts = await api.get<{ data: Contact[] }>('/v1/crm/contacts?limit=10');
await api.post('/v1/tasks', { title: 'Follow up' });
```

Errors throw `WeldApiError` with `status`, `code`, `message`.

### Looking like the platform

Build the screens from `@weldsuite/app-sdk/ui`, the MIT copy of the platform's components, so the app reads like a WeldSuite module, not a website. Import `@weldsuite/app-sdk/ui/styles.css` once in `main.tsx` (peer: `lucide-react`); inside WeldSuite the host pushes the live theme and design tokens, so don't hard-code colours.

- **A list of records** (clients, orders, …): `EntityGrid`, full width with no page title, like WeldCRM's People. The first column holds the name (checkbox and `Avatar`), statuses are `selectConfig` pills, filters are `filterConfigs` + `activeFilters`, `onRowClick` opens the record.
- **A record**: `SplitView` with a `DetailPanel` beside the grid: `DetailPanelHeader` (avatar, title, `PanelButton` actions, previous, next and close), `Tabs` for its sections, `PropertyList` / `PropertyGroup` / `PropertyRow` for its fields.
- **Forms**: `Form`, `FormField`, `Input`, `Select`, `Textarea`, `FormActions`. **Messages**: `Alert`, `EmptyState`, `bridge.toast()`, `bridge.confirm()`.
- Pass translated `labels` (and `filterLabels`) in the member's `locale`; the kit's defaults are English.

## 4. Storage endpoints (what the SDK calls)

All on the external API (called through the host; the install's granted scopes apply); responses use `{ data }` / `{ data, pagination: { totalCount, hasMore, cursor } }` envelopes, errors `{ error: { code, message } }`.

- `GET /v1/app-storage/collections/{collection}/records`, query: `limit`, `cursor`, `filter` (JSON string, jsonb containment, e.g. `{"status":"open"}`)
- `POST /v1/app-storage/collections/{collection}/records`, body `{ data }`
- `GET /v1/app-storage/collections/{collection}/records/{id}`
- `PATCH /v1/app-storage/collections/{collection}/records/{id}`, body `{ data }`, **replaces** the document
- `DELETE /v1/app-storage/collections/{collection}/records/{id}`, 204
- `GET /v1/app-storage/kv/{key}` / `PUT /v1/app-storage/kv/{key}` (body `{ value }`) / `DELETE /v1/app-storage/kv/{key}`

Everything else on `/v1/*` (CRM, tasks, tickets, …) works the same way, **subject to granted scopes**.

## 5. Scopes

Format: `resource:action`, `resource:*`, or `*` (avoid `*`). App storage needs no scope. Examples of the shape:

- `crm:read`, read CRM objects (contacts, customers, leads, …)
- `crm:write`, create/update CRM objects
- `tasks:read`, `tasks:write`, WeldFlow tasks
- `tickets:read`, `tickets:write`, WeldDesk tickets
- `commerce:*`, all commerce actions
- `mail_messages:read`, `mail_messages:write`, `mail_drafts:write`, WeldMail (shared mailboxes only, via `api.mail`)
- `mail_messages:send`, send email. Never granted by `*` or `mail_messages:*`: request it by name, and only if the app really sends

Request the **narrowest** scopes that work; the workspace admin sees and consents to the list at install time, and new scopes on an update require re-consent.

## 6. weld CLI

Env: `WELD_API_KEY` (a `wsk_…` workspace API key with `user-apps:manage`, from Settings → API keys) and optional `WELD_API_URL` (default `https://api.weldsuite.eu`; test: `https://api.test.weldsuite.eu`). `weld login` is interactive-only — CI always uses `WELD_API_KEY`.

| Command | Purpose |
| --- | --- |
| `weld app init [dir] [--name --code]` | Scaffold a new app (Vite + React + SDK + manifest + this skill + GitHub Actions deploy workflow). |
| `weld app create [dir]` | Scaffold if needed, then register the app from `weldapp.json`. |
| `weld app dev [--port --shell-port --no-shell --no-open --tunnel --user-id]` | Local shell (sidebar chrome + real bridge) + Vite. Also registers `/apps/{code}` for the platform. Bare tab: `npm run dev` + SDK `localDev`. |
| `weld app deploy [--dir dist] [--changelog text] [--skip-build] [--github]` | Validate manifest → run build → upload `dist/**` as a new version. `--github` (the default in GitHub Actions with `id-token: write` and no key) deploys with the run's OIDC token. |
| `weld app publish [--notes text]` | Submit for public app-store review. |
| `weld app list` | Table of your apps (code, name, visibility, review status, installs). |
| `weld skill install [--force]` | Install this skill + CLAUDE.md snippet into another project. |
| `weld --help` / `weld --version` | Help / version. |

**CI/CD:** scaffold ships `.github/workflows/deploy-weld-app.yml`. Connect the repository to the app in WeldSuite (Apps → Manage → the app → Deploy from GitHub: repository, branch, workflow file); every push to that branch then deploys with GitHub's OIDC token, no secret. Optionally set variable `WELD_API_URL` for the test API. Raise `weldapp.json` `version` for a release; an unchanged version deploys with the commit appended (`1.2.0+0a1b2c3`). Use `publish` only for store review (workflow_dispatch input, needs a `WELD_API_KEY` secret), not on every push. Other CI: `WELD_API_KEY` + `npm install -g @weldsuite/cli` + `weld app deploy`.

## 7. Definition of Done for a WeldSuite app change

- [ ] `npm run build` and `npm run typecheck` pass (strict TS, no `any`, no `@ts-ignore`).
- [ ] Every storage collection used in code is declared in `weldapp.json` → `collections`.
- [ ] Every custom field the app reads or writes on a record is declared in `weldapp.json` → `customFields`.
- [ ] Every non-storage API call is covered by a scope in `weldapp.json` → `scopes` (narrowest possible).
- [ ] Screens are built from `@weldsuite/app-sdk/ui` (record lists as `EntityGrid`, records in a `DetailPanel`), not hand-made CSS.
- [ ] UI respects both themes (`light` and `dark` via `data-theme`) and renders sensibly while `status` is `connecting` / `error`.
- [ ] `update()` calls send the **full document** (PATCH replaces, not merges).
- [ ] `version` in `weldapp.json` bumped (semver) before `weld app deploy`.
- [ ] No hand-rolled token handling or direct `fetch` to WeldSuite, all API access goes through `WeldApi` / the bridge.
- [ ] Deployed with `weld app deploy` (or verified via `weld app dev`) inside a workspace, not just in a local tab.
