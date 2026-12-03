<div align="center">

# WeldSuite

CRM, helpdesk, email, projects, commerce, accounting, meetings, and team chat in one suite, behind one login, on one shared data model.

</div>

---

## What's inside

WeldSuite is one platform built from modules that share the same customer, contact, and invoice. No per-tool data silos.

| Module | What it does |
|---|---|
| **WeldCRM** | Contacts, customers, leads, opportunities, pipelines, quotes |
| **WeldDesk** | Helpdesk, tickets, conversations, knowledge base, SLAs, AI copilot |
| **WeldMail** | Email client with AI drafting and multi-account support |
| **WeldFlow** | Projects, tasks, sprints, whiteboards, docs |
| **WeldConnect** | Workspace workflow automation, integrations, and connectors |
| **WeldCommerce** | Products, orders, discounts, and a website builder |
| **WeldBooks** | Double-entry accounting with multi-jurisdiction tax support |
| **WeldStash** | Warehouse management (inventory, pick lists, cycle counts) |
| **WeldHost** | Domain registration, DNS, email forwarding |
| **WeldMeet** | Video meetings and scheduling |
| **WeldChat** | Slack-style internal team chat |
| **WeldAgent** | AI assistants wired into every module |
| **WeldApps** | User-built apps hosted in a sandbox and distributed via an app store |

## Tech stack

- **Frontend (platform):** Vite + React 19 SPA, TanStack Router (file-based), OIDC sign-in, Tailwind v4, shadcn/ui
- **Other frontends:** TanStack Start and Next.js (portals, admin console, docs), Expo / React Native and native iOS/Android (mobile apps), Electron (desktop)
- **Backend:** Rust (`rust/`): one `weldsuite` binary, one container image, a Helm chart
- **Database:** PostgreSQL, a master database plus one database per workspace (SeaORM)
- **Infra:** Kubernetes in the EU; NATS JetStream, Valkey, S3-compatible storage
- **Tooling:** pnpm 10.34.5 + Turborepo, Node 22+, Cargo

## Repository layout

```
apps/
  web/        Browser frontends: platform (main SPA), admin, portals, docs
  mobile/     Expo / React Native apps
  ios/        Native iOS apps
  android/    Native Android apps
  tools/      Dev tooling (storybook, collab-rooms, dashboards)
  desktop/    Desktop shell
rust/         The backend: modules, shared crates, schema, migrations, Helm chart
packages/
  core/       db, permissions, i18n, emails, realtime, and other primitives
  clients/    Typed API clients + shared Zod schemas
  design/     Shared UI component libraries
  sdk/        Published, permissively-licensed SDKs (app-sdk, cli, widget-sdk)
  config/     Shared eslint / typescript configs
```

The API is the Rust backend in `rust/`, one crate per module in `rust/modules`. [AGENTS.md](./AGENTS.md) maps the rest.

## Configuration & deployment

Every merge to `main` is built into the images the EU install runs (`rust-images.yml`). The EU **test** cluster (`app.test.weldsuite.eu`) runs each `main` build, and **production** (`app.weldsuite.eu`) follows it automatically once the build has soaked on test and CI has passed (ADR OPS-020). The private repo `weldsuite/weldsuite-deploy` holds the clusters' configuration and secrets; this repository's GitHub secrets are listed in [`.github/SECRETS.md`](./.github/SECRETS.md). Self-hosted installs use tagged releases.

Hosted WeldSuite at [weldsuite.eu](https://www.weldsuite.eu) is the supported product. The AGPL source is public so you can audit, contribute, and self-host; self-hosting is not a supported product offering.

## License

WeldSuite is licensed under the **GNU Affero General Public License v3.0**. See [LICENSE](./LICENSE).

The published SDKs under `packages/sdk/` (`@weldsuite/app-sdk`, `@weldsuite/cli`, `@weldsuite/helpdesk-widget-sdk`) use permissive licenses (MIT / Apache-2.0) so you can embed them in your own apps without AGPL obligations. Each SDK package declares its own license.

The **WeldSuite name and logo are trademarks** and are *not* covered by the AGPL. See [TRADEMARK.md](./TRADEMARK.md). Forks must rebrand.

## Contributing

WeldSuite is built by the WeldSuite team. The source is public so you can audit and self-host it, but this repository does not take outside contributions: **only members of the [weldsuite](https://github.com/weldsuite) organization can open pull requests and issues.** Team members: start with [CONTRIBUTING.md](./CONTRIBUTING.md), which covers dev setup, the pull-request flow and the Contributor License Agreement (CLA). By participating you agree to our [Code of Conduct](./CODE_OF_CONDUCT.md).

Not on the team and found a problem? Security issues go through [SECURITY.md](./SECURITY.md); anything else to [weldsuite.eu](https://www.weldsuite.eu).

## Security

Found a vulnerability? **Please don't open a public issue.** See [SECURITY.md](./SECURITY.md) for how to report it privately.

Copyright © 2026 WeldReach B.V.
