# {{APP_NAME}}

A [WeldSuite](https://www.weldsuite.eu) app scaffolded with `weld app init`. It runs inside the WeldSuite platform in a sandboxed iframe and uses [`@weldsuite/app-sdk`](https://www.npmjs.com/package/@weldsuite/app-sdk) for the host bridge and workspace-scoped API access (the WeldSuite App API at `https://api.weldsuite.eu/v1`).

## Project layout

- `weldapp.json`, the app manifest (code, name, version, scopes, storage collections). Validated on every deploy.
- `src/App.tsx` and `src/ItemPanel.tsx`, the app UI, built from [`@weldsuite/app-sdk/ui`](https://www.npmjs.com/package/@weldsuite/app-sdk) so it looks like the platform's own modules: a record grid with the open record's panel beside it, over the app's `items` storage collection.
- `src/strings.ts`, the app's strings in English and Dutch, chosen by the member's language.
- `CLAUDE.md` + `.claude/skills/weldsuite-app/`, guidance for Claude Code so an agent can build features in this app unassisted.

## Commands

```bash
npm install          # install dependencies

export WELD_API_KEY=wsk_...   # workspace API key (Settings → API keys)
# or: weld login
weld app create      # register (scaffolds too if weldapp.json is missing)
weld app info        # metadata / visibility / review
npm run dev          # bare tab (SDK localDev — no chrome)
weld app dev         # local shell + Vite (opens browser); --tunnel for hosted platform
weld app deploy      # build + upload a new version (uses weldapp.json's version)
weld app versions    # list uploaded versions
weld app update      # sync metadata from weldapp.json
weld app oauth --create  # optional server-to-server credentials
weld app publish     # optional: submit to the public app store
```

The developer portal is optional — this CLI covers create → deploy → publish → manage.

## CI/CD (GitHub Actions)

This scaffold includes [`.github/workflows/deploy-weld-app.yml`](.github/workflows/deploy-weld-app.yml).

1. Push the app to your own GitHub repository.
2. In WeldSuite, open **Apps → Manage → your app → Deploy from GitHub** and connect the repository (`owner/name`), branch `main` and workflow `deploy-weld-app.yml`. No API key or secret: the workflow proves where it runs with GitHub's OIDC token (`permissions: id-token: write`).
3. Optionally set Actions variable **`WELD_API_URL`** to `https://api.test.weldsuite.eu` for the test API (default is production `https://api.weldsuite.eu`).
4. Push to `main` (or run **Actions → Deploy WeldApp → Run workflow**). The workflow builds and runs `weld app deploy --github`. Raise `version` in `weldapp.json` for a release; a push that doesn't deploys as that version with the commit appended (`1.2.0+0a1b2c3`).

Use **`weld app publish`** (or the workflow’s `publish` input on `workflow_dispatch`, which needs a `WELD_API_KEY` secret with `user-apps:manage`) only when you want public App Store review — not on every push.

Other CI systems: set `WELD_API_KEY` (a `wsk_…` key with `user-apps:manage`, Settings → API keys) and optionally `WELD_API_URL`, install Node 22 + `@weldsuite/cli`, then `weld app deploy`.

## Notes

- **Bare local preview:** `npm run dev` and open `http://localhost:5173/`. The scaffold opts into SDK `localDev` in Vite DEV (mock host + in-memory storage + banner).
- **Local shell:** `weld app dev` opens a WeldSuite-like shell (`http://localhost:4173/`) with sidebar chrome and the real postMessage bridge (in-memory storage). Also registers `/apps/{code}` for the real platform (`--tunnel` when hosted).
- Bump `version` in `weldapp.json` before each deploy.
- Declare every storage collection you use under `collections` in `weldapp.json`.
- Any WeldSuite API beyond app storage requires the matching entry in `scopes` (e.g. `people:read`), consented by the workspace admin on install.
- Optional listing fields: `websiteUrl`, `privacyUrl`, `screenshots`, `webhookUrl` (receives `app.installed` / `app.uninstalled`).
