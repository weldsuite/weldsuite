<!-- weldsuite-app-skill -->
# CLAUDE.md, {{APP_NAME}}

This project is a **WeldSuite app**: a small Vite + React SPA that runs inside the WeldSuite business platform in a sandboxed iframe. For the full field-by-field manifest reference, bridge protocol, storage API, and deploy checklist, load the `weldsuite-app` skill at `.claude/skills/weldsuite-app/SKILL.md`.

## What a WeldSuite app is

- The platform renders `dist/index.html` in a sandboxed iframe and completes a postMessage handshake with `@weldsuite/app-sdk` (`weldapp:ready` → `weldapp:init`).
- The init payload provides theme (`light`/`dark`), locale, the current user and the platform design tokens. There is no token in the iframe: the SDK hands API calls to the platform, which makes them with the member's session and the app's granted scopes.
- The app gets per-app storage on the WeldSuite API: document collections and a key-value store. Broader API access (CRM, tasks, tickets, …) requires scopes declared in the manifest and granted at install time.

## Key files

- `weldapp.json`, the manifest. `code` is the permanent identity; bump `version` (semver) before every deploy; declare storage `collections` and API `scopes` here.
- `src/main.tsx`, mounts `WeldAppProvider` + `WeldAppGate`; don't remove them, the app cannot talk to WeldSuite without the provider.
- `src/App.tsx`, app UI. Uses `useWeldApp()` (theme/locale/user/bridge), `useCollection('items')` (typed storage CRUD), and `api.people.list()` as a `/v1` example.
- `src/styles.css`, themes via `:root[data-theme='dark']`; keep new styles working in both themes.

## Storage API (via the SDK, don't hand-roll fetches)

```ts
const items = useCollection<Item>('items');   // or api.records<Item>('items')
await items.list({ limit: 50, filter: { done: false } }); // jsonb containment filter
await items.create({ title: 'x', done: false });
await items.update(id, fullDocument);          // replaces the whole document
await items.remove(id);
await api.kv.set('key', value); await api.kv.get('key'); await api.kv.delete('key');
```

Every collection used in code must be declared in `weldapp.json` → `collections`.

## Deploy flow

1. `npm run build` must pass (deploy runs it for you).
2. Bump `version` in `weldapp.json` (strict semver).
3. `weld app deploy` (needs `WELD_API_KEY` or `weld login`; app must be registered once via `weld app create`).
4. Or push to GitHub: the scaffold includes `.github/workflows/deploy-weld-app.yml`. Connect the repository to the app once in WeldSuite (Apps → Manage → the app → Deploy from GitHub); the workflow then deploys every push to `main` with GitHub's OIDC token, no secret. A push that doesn't raise `version` deploys as that version with the commit appended (`1.2.0+0a1b2c3`).
5. `weld app publish` only when the user wants it in the public store (not every CI push).

## Rules

- Keep TypeScript strict; no `any`, no `@ts-ignore`.
- The bridge connects inside WeldSuite, or in **local preview** when `localDev` is opted in (scaffold uses `import.meta.env.DEV`). Open `http://localhost:5173/` for a bare tab; use `weld app dev` for the local shell (sidebar chrome + real bridge) or `--tunnel` / platform `/apps/{code}` for real API.
- Build screens from `@weldsuite/app-sdk/ui` so the app looks like the platform: `EntityGrid` for record lists, `SplitView` + `DetailPanel` for a record, `Form` / `FormField` for forms (skill §3, "Looking like the platform").
- New user-visible behaviour should respect `theme` and degrade gracefully while `status !== 'ready'`.
