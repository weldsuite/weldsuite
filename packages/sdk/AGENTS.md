# Published SDKs and WeldApps (`packages/sdk`)

These packages are published for use outside WeldSuite, under permissive
licences (MIT) so they can be embedded without AGPL obligations. Read the root
`AGENTS.md` first; this file adds what is specific to the SDKs.

| Package | What it is | Must stay in step with |
|---|---|---|
| `app-sdk` (`@weldsuite/app-sdk`) | Bridge, typed API client and React hooks for WeldApps | The platform host (`apps/web/platform/app/weldapps/host/`) and the CLI's local shell (`cli/src/local-shell/html.ts`) |
| `cli` (`@weldsuite/cli`) | The `weld` command: `weld app init/create/deploy/publish`, `weld skill install`, `weld storefront deploy` (a merchant-built shop to WeldCommerce's hosting, `/storefront-deploy/v1`) | `cli/src/manifest.ts` is a copy of the `weldapp.json` schema in `@weldsuite/app-api-client/schemas/user-apps` |
| `helpdesk-widget-sdk` | Embeds the WeldDesk chat widget | `apps/web/helpdesk-widget/test-local.html` mirrors `src/core/IframeManager.ts` |
| `forms-embed` | Embeds WeldForms forms (inline, popup, slider, …) | The forms-portal embed view and `apps/web/platform/app/weldforms/share/embed-snippet.ts` (same attribute names) |
| `panel-sdk` | WeldPanel analytics for websites and web apps | The collector in `rust/modules/panel` |
| `cursor-plugin` | Connects Cursor to WeldFlow tasks | |
| `commerce-sdk` (`@weldsuite/commerce-sdk`) | Client for the WeldCommerce storefront API (`/storefront/v1`): catalogue, carts, checkout, Mollie payments, shoppers, B2B | The Rust storefront routes (`rust/modules/commerce/src/storefront/`, `rust/crates/commerce-domain`) and the starter shop `apps/web/commerce-starter`; not on npm yet |

A protocol change lands on both sides in one PR. Keep these packages free of
internal imports a consumer can't install, and keep their READMEs current:
they are the public documentation.

## WeldApps

Users build their own apps for the platform: static bundles hosted in R2,
rendered in a sandboxed iframe at `/apps/{code}`, distributed through the App
Store (`private`: the authoring workspace only; `public`: everyone, after
manual review), optionally paid through Stripe Connect. Apps, first-party ones
included, live in their own repositories (WeldCoach: `weldsuite/weldcoach`),
never in this one; they reach WeldApps by upload or from a connected Git
repository.

- **Master DB** (`packages/core/db/src/schema/user-apps.ts`): `user_apps`,
  `user_app_versions`, `user_app_installs` (a workspace's consent grant),
  `user_app_tokens` (`wsat_` tokens, stored as SHA-256 hashes),
  `user_app_oauth_clients`, `user_app_dev_sessions`, `app_developer_accounts`.
- **Tenant DB**: apps store data only in the generic `app_records` and
  `app_kv` tables (`user-app-data.ts`). **An app never gets its own tables.**
- **Manifest** (`weldapp.json`): Zod schema in
  `@weldsuite/app-api-client/schemas/user-apps`, copied into the CLI. It
  declares scopes, storage collections and `agentTools`, which the MCP server
  exposes automatically. Its `icon` may name an image in the bundle; the upload checks
  it, and the bundle host serves it at `/public/user-apps/<code>/_icon/<version>`
  (`rust/crates/apps-domain/src/icon.rs`).
- **APIs**: management in `rust/modules/core-apps` (member session); the CLI
  surface in `rust/modules/external-api/src/user_apps.rs` (`wsk_` keys, scope
  `user-apps:manage`); the data plane at `/v1/app-storage`
  (`app_storage.rs`), with OAuth `client_credentials` at `/v1/oauth/token`.
- **Bridge protocol 2: no token in the iframe.** The host makes the app's API
  calls (the `fetch` bridge method) with the member's session. Community apps
  go through `/api/user-apps/code/:code/gateway/v1/*` (`rust/modules/core-apps`),
  which swaps the session for a server-cached `wsat_` token and forwards to
  the public API, where scopes are enforced.
- **Platform UI**: host and bridge in `apps/web/platform/app/weldapps/host/`
  (frames stay alive in the shell's frame layer, positioned over the page slot
  by `frame-store.ts`), developer pages in `app/weldapps/manage/`, the store
  section in `app/appstore/custom-apps-section.tsx`. Permissions:
  `weldapps:read|develop|publish|manage`.
- **Scaffold**: `cli/templates/app/` is what `weld app init` writes, including
  the agent guidance and the `weldsuite-app` skill an app's developer gets.
  Change it when the SDK or manifest changes.

Design and decisions: `design/modules/weldapps.md` and the `APPS-*` ADRs in
`weldsuite-documentation`.
