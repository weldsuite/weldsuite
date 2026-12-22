# @weldsuite/cli

`weld`, the CLI for building, deploying, and publishing **WeldSuite apps**: separate Vite frontends that run inside the WeldSuite platform in a sandboxed iframe, with per-app storage and scoped access to the WeldSuite App API (`https://api.weldsuite.eu/v1`).

**CLI-first.** You can create, preview, ship, and manage apps from the terminal. The platform's developer console (**Apps → Developer console**) offers the same manage flows in the browser.

Zero-fat by design: the only runtime dependency is `zod` (for validating `weldapp.json` exactly like the server does).

## Install

Production (npm registry):

```bash
npm install -g @weldsuite/cli
# or one-shot:
npx @weldsuite/cli --help
weld --version
```

From this monorepo (contributors only):

```bash
pnpm --filter @weldsuite/cli build
pnpm --filter @weldsuite/cli exec weld --version
```

Requires Node 20+. The published package is `@weldsuite/cli` on the public npm registry (`latest` tag).

## Authentication

### Interactive (recommended)

```bash
weld login
```

Opens the developer portal, shows a short device code, and after you confirm + pick a workspace, stores a personal API key under `~/.config/weldsuite/credentials.json` (mode `0600`). Then:

```bash
weld whoami
weld app list
weld logout          # removes the local file (revoke “Weld CLI” in Settings if desired)
```

### CI / scripts

```bash
export WELD_API_KEY=wsk_...   # always wins over the login session
```

`weld login` is **interactive only** (browser device code). GitHub Actions needs no key once the repository is connected to the app (see below); other CI uses a dedicated `WELD_API_KEY` with scope `user-apps:manage`.

| Variable | Required | Description |
| --- | --- | --- |
| `WELD_API_KEY` | for CI | Workspace or personal API key (`wsk_…`) with `user-apps:manage`. Overrides `weld login`. |
| `WELD_API_URL` | no | External API base. Default: `https://api.weldsuite.eu` (test: `https://api.test.weldsuite.eu`). |
| `WELD_APP_API_URL` | no | app-api host used by `weld login`. Derived from `WELD_API_URL` when unset. |
| `WELD_LOGIN_URL` | no | Platform origin for the browser step (`/cli-auth`). Derived from `WELD_API_URL` when unset; the server only accepts its own platform or `localhost`. |
| `WELD_DEV_USER_ID` | with workspace keys | WeldSuite user id that should see `weld app dev` previews. Personal keys infer this. |
| `WELD_PLATFORM_URL` | no | Platform SPA origin for `/apps/{code}` deep links (default derived from `WELD_API_URL`). |

### GitHub Actions (scaffolded)

`weld app init` / `weld app create` copies `.github/workflows/deploy-weld-app.yml` into new apps. On push to `main` (or `workflow_dispatch`) it installs deps, installs `@weldsuite/cli`, and runs `weld app deploy --github`.

**Connect the repository once**, in WeldSuite: **Apps → Manage → your app → Deploy from GitHub**, with the repository (`owner/name`), the branch (`main`) and the workflow file (`deploy-weld-app.yml`). The job asks the API which audience it wants (`GET /v1/user-apps/git-deploys`) and GitHub for an OIDC token for it (`permissions: id-token: write`); WeldSuite deploys only runs of that workflow, on that branch, of that repository, as the member who connected it. No API key or secret.

| Name | Where | Notes |
| --- | --- | --- |
| `WELD_API_URL` | Actions **variable** (optional) | Leave unset for production (`https://api.weldsuite.eu`). Set `https://api.test.weldsuite.eu` for the test stack. |
| `WELD_API_KEY` | Actions secret (optional) | Only for the `publish` input (store review): `wsk_…` with `user-apps:manage`, from WeldSuite **Settings → API keys**. |

**Versions:** `version` in `weldapp.json` (strict semver `x.y.z`). A deploy from GitHub whose version is already in use goes up as that version with the commit appended (`1.2.0+0a1b2c3`); a deploy with a key rejects it.

**Deploy vs publish**

| Command | When |
| --- | --- |
| `weld app deploy` | Every release to your workspace (CI default). Uploads `dist/**` as a new version. |
| `weld app publish` | Only when you want a **public** App Store listing / review. Optional on `workflow_dispatch` (`publish: true`); do not auto-run on every push. |

**Other CI (GitLab, Circle, etc.):** set `WELD_API_KEY` (+ optional `WELD_API_URL`), install Node 20+, `npm install`, `npm install -g @weldsuite/cli`, then `weld app deploy --changelog "…"`.

## Commands

```text
weld login [--no-browser] [--api-url <url>] [--login-url <url>]
weld logout
weld whoami [--check]
weld app init [dir] [--name <name>] [--code <code>] [--force]
weld app create [dir] [--name <name>] [--code <code>] [--force]
weld app info [--code <code>]
weld app list
weld app update [--from-manifest] [--name …] [--description …] [--icon …] [--category …]
                [--website-url …] [--privacy-url …] [--webhook-url …] [--active|--inactive]
weld app versions [--code <code>]
weld app dev [--port <n>] [--shell-port <n>] [--no-shell] [--no-open] [--tunnel] [--user-id <id>]
weld app deploy [--dir <dist>] [--changelog <text>] [--skip-build] [--github]
weld app publish [--notes <text>]
weld app oauth [--create|--rotate|--show] [--code <code>]
weld app delete [--code <code>] [--yes]
weld skill install [--force]
weld storefront deploy [--dir <dist>] [--prod] [--skip-build] [--config <file>]
weld agent connect [dir] [--name <name>] [--permission-mode <mode>] [--no-worktree]
                   [--worktrees <dir>] [--parallel <n>] [--model <model>] [--claude <path>]
weld --help | --version
```

| Command | Purpose |
| --- | --- |
| `login` | Browser device-code flow on the platform's `/cli-auth` page; mints a personal key with `user-apps:manage` and `agents:connect`. |
| `logout` | Delete the local credentials file. |
| `whoami` | Print the active identity; `--check` pings the API. |
| `app init` | Scaffold a Vite + React app wired to `@weldsuite/app-sdk`. |
| `app create` | Scaffold if needed, then register (`POST /v1/user-apps`). |
| `app info` | Show one app's metadata, visibility, and review status. |
| `app list` | Table of your workspace apps. |
| `app update` | Patch metadata (`PATCH /v1/user-apps/:id`); default syncs from `weldapp.json`. |
| `app versions` | List uploaded versions. |
| `app dev` | Vite + **local shell** (sidebar chrome + real SDK bridge, in-memory storage). Opens `http://localhost:4173/` by default. Also registers a preview so `/apps/{code}` on the platform can iframe the same server (`--tunnel` for hosted HTTPS). Bare tab without shell: `npm run dev` + SDK `localDev`. |
| `app deploy` | Validate manifest, build, upload `dist/**`. In GitHub Actions without a key (or with `--github`), with the run's OIDC token. |
| `app publish` | Submit for public store review (sets visibility `public`). Official publishers auto-approve. |
| `app oauth` | Create / rotate / show the OAuth client for server-to-server calls. |
| `app delete` | Soft-delete the app (refused while other workspaces still install it). |
| `skill install` | Drop the `weldsuite-app` skill + CLAUDE.md snippet into `.claude/`. |
| `storefront deploy` | Build a shop you made yourself and upload its static output to WeldCommerce's hosting; `--prod` makes it live. See below. |
| `agent connect` | Use Claude Code on this computer from WeldChat, as your own agent. See below. |

## Your own Claude Code in WeldChat

`weld agent connect` connects a folder on your computer to an agent of your own
in WeldSuite. Mention it in a chat, or in the chat of a task, and Claude Code
does the work here; the replies are posted as the agent, not as you.

```bash
weld login                  # again, when you last did it with a version before 0.5.0
cd my-repository
weld agent connect
```

Keep the command running; Ctrl+C disconnects. It only makes outgoing requests,
so no port is opened.

- **One session per chat.** Every chat has its own Claude Code session, which
  later messages continue. In a Git repository each chat also gets its own
  worktree and branch (`weld/<chat>`), next to the repository;
  `--no-worktree` works in the folder itself.
- **Only you give it work**, by writing in WeldChat. Messages of colleagues, and
  messages sent through the API or an MCP client with your account, are refused.
- **Permission is asked in the chat.** Approve or reject with the buttons, or
  answer `approve` or `reject`. `stop` interrupts it. What your own Claude Code
  settings allow without asking is not asked in the chat either.
- `--permission-mode` is `acceptEdits` in a chat's own worktree and `manual`
  otherwise. `bypassPermissions` is refused.
- What it reads and writes in the chat, the commands it asks about included, is
  visible to everyone in that chat.

It needs Claude Code installed and signed in on this computer, and the
permissions to use and create WeldAgent agents.

## Hosting a shop you build (WeldCommerce)

A WeldCommerce sales channel can be hosted from your own code: any static
build (Vite, Astro, …) that calls the storefront API from the browser with a
publishable key (`@weldsuite/commerce-sdk`). WeldSuite serves it on the
shop's own address, with a preview address for every deployment.

1. In WeldSuite, create the channel's online store with **Host my own code**
   (WeldCommerce → Online store), give it an address (Settings → Apps →
   WeldCommerce → Online store), and create a **deploy key** for the channel
   (Settings → Apps → WeldCommerce → Channels → Keys).
2. Deploy:

   ```bash
   export WELDCOMMERCE_API_URL=https://app.weldsuite.eu
   export WELDCOMMERCE_DEPLOY_KEY=wcd_…   # a secret: keep it in your CI's secrets
   weld storefront deploy          # preview
   weld storefront deploy --prod   # live
   ```

Optional `weldstorefront.json` next to `package.json`:

```json
{
  "spa": false,
  "cleanUrls": true,
  "redirects": [{ "from": "/old-shop", "to": "/", "status": 301 }],
  "headers": [{ "source": "/assets/*", "headers": { "Cache-Control": "public, max-age=31536000, immutable" } }]
}
```

`spa: true` answers every path without a file with `index.html`; otherwise a
`404.html` answers. `cleanUrls` serves `/about` from `about.html` or
`about/index.html`. Limits: 2,000 files, 200 MiB per deployment, 25 MiB per
file. Hidden files are not uploaded (but `.well-known/`).

## Portal-free happy path

```bash
weld login
# or for CI: export WELD_API_KEY=wsk_...
# optional for test: export WELD_API_URL=https://api.test.weldsuite.eu

weld app create expense-notes --name "Expense Notes" --code expense-notes
cd expense-notes && npm install

weld app list
weld app info

npm run dev                  # bare tab (SDK localDev, no chrome)
weld app dev                 # local shell + Vite (opens browser); add --tunnel for hosted platform
# bump version in weldapp.json
weld app deploy --changelog "First release"
weld app versions

# optional manage
weld app update              # sync listing fields from weldapp.json
weld app oauth --create      # once, if your backend needs client_credentials

# optional public store
weld app publish --notes "Initial review"
```

Install the app in your workspace (**App Store → Custom apps**) so `/apps/{code}` appears on the real platform. The local shell does not require that install.

## Errors

API errors are rendered from the platform's `{ error: { code, message } }` envelope. Missing credentials point at `weld login` (or `WELD_API_KEY` for CI) instead of a stack trace.

## Related

- [`@weldsuite/app-sdk`](https://www.npmjs.com/package/@weldsuite/app-sdk) — runtime SDK (bridge + API client + React bindings).
- CLI sign-in: `https://app.weldsuite.eu/cli-auth` (opened by `weld login`; your own install's platform with `WELD_LOGIN_URL`).
- Developer console in the platform: `https://app.weldsuite.eu/apps/manage` (same manage features).

## License

MIT
