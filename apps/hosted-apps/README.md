# First-party hosted WeldApps

WeldSuite-owned apps that live here as **separate Vite frontends**. They are not compiled into the platform SPA (`apps/web/platform`). The install keeps each published bundle in its public bucket, serves it at `/public/user-apps/{code}/`, and the platform renders it in a sandboxed iframe at `/apps/{code}`.

Each app is a normal WeldApp:

- Same scaffold as `weld app init` (`weldapp.json`, `@weldsuite/app-sdk`)
- Same scoped public API (`/v1`). The iframe holds no token: the platform passes each call through the app gateway (`/api/user-apps/code/{code}/gateway/v1/…`), which uses a short-lived session token for the install. That token acts as the member using the app, so it can do no more than the install's granted scopes **and** that member's own permissions allow, and writes are attributed to the member.
- Same install path (`workspace_installed_apps` with `appType: 'user'`)

## Layout

```text
apps/hosted-apps/
  <code>/          # one folder per app; folder name = weldapp.json `code`
    weldapp.json
    package.json
    src/
```

Copy `packages/sdk/cli/templates/app` (or run `weld app init` and move the result here). Prefer workspace deps:

```json
"@weldsuite/app-sdk": "workspace:*"
```

Do not put a package under `_template/`: that name is ignored by CI and `pnpm-workspace.yaml`.

## Official publisher

Apps created from a workspace listed in `WELDSUITE_APP_PUBLISHER_WORKSPACE_IDS` (an environment variable of the `weldsuite` server, see `rust/README.md`) get `publisherType: weldsuite`. They skip public-store review and show an **Official** badge in the App Store.

## Local loop

```bash
cd apps/hosted-apps/<code>
pnpm install
pnpm exec weld login                 # browser sign-in on the platform's /cli-auth page
# or, in CI: export WELD_API_KEY=wsk_... (scope user-apps:manage)
export WELD_API_URL=https://api.test.weldsuite.eu    # or production
pnpm exec weld app create            # once
pnpm exec weld app dev               # platform on localhost:3000
# pnpm exec weld app dev --tunnel    # hosted HTTPS platform
pnpm exec weld app deploy
pnpm exec weld app publish           # auto-approves for official publishers
```

With a workspace key instead of `weld login`, `weld app dev` also needs `WELD_DEV_USER_ID` (the WeldSuite user who should see the preview).

## Deploying

Nothing deploys hosted apps automatically: deploy with `weld app deploy` (the local loop above) to the install you point `WELD_API_URL` at. Bump `version` in `weldapp.json` before deploying a change: duplicate versions are rejected. A new version serves at once.

Existing first-party **SPA modules** (WeldCRM, WeldDesk, WeldCommerce, …) stay in `apps/web/platform`. Do not migrate them here unless that is an explicit follow-up. (WeldCommerce briefly shipped as a hosted app and is an SPA module again.)

## Apps

| Folder | What it is |
|---|---|
| [`weldcoach`](weldcoach/README.md) | A client list for personal trainers on top of WeldCRM people: plans, payments, measurements and notes. |
