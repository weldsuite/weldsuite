# Mobile apps (`apps/mobile`)

One Expo app per module (Expo 57, React Native 0.86, Expo Router):
`weldagent-app`, `weldchat-app`, `weldcrm-app`, `welddesk-app`,
`weldflow-app`, `weldpass-app`, `weldsocial-app`, `weldstash-app`. Read the
root `AGENTS.md` first; this file adds what is specific to the apps.

`weldpass-app` is the first app without Expo's US-hosted services (no push,
no EAS Update, no Observe, no Mixpanel): every release is a native build, and
its own `README.md` says what else differs.

- `_template/` is the scaffold for a new app: run `pnpm create:mobile-app` from
  the root rather than copying an app by hand. It is not a workspace package.
- `_shared/` is `@weldsuite/mobile-realtime` and the shared eslint pieces.
- Shared UI is `@weldsuite/mobile-ui`.
- Each app has its own translations in `lib/i18n/locales/` (`en.ts`,
  `nl.ts`), not `@weldsuite/i18n`. Every new string goes in both.

## One build serves EU and self-hosted

Each app is one build for WeldSuite EU and self-hosted servers (ADR MOB-006).
It starts on the EU server its build names (`EXPO_PUBLIC_EU_SERVER_URL`); with
`EXPO_PUBLIC_SERVER_PICKER=on` the person can choose a self-hosted server at
sign-in instead. WeldSuite Global is retired (ADR OPS-025): there is no
`global` server kind, and a device that saved one starts on EU. Hosts,
sign-in and edition flags come from `@weldsuite/mobile-platform`:

- **Read `EXPO_PUBLIC_*` server values only in the app's `lib/server.ts`.**
  Expo inlines them only when written out in full in the app's own code.
- **Call `getMobileRuntime()` inside a function or component, never at module
  level**: the runtime is booted by `<ServerRuntimeGate>` in `app/_layout.tsx`.
- **Sign-in state comes from `@weldsuite/mobile-platform/auth`**: OIDC through
  the server's identity provider (WeldID on EU, any OIDC provider
  self-hosted), on the server's own page (`HostedLoginScreen`). There is no
  Clerk; importing `@clerk/*` is a lint error
  (`_shared/eslint/auth-facade.cjs`). WeldID tokens name no workspace, so
  requests and sockets name the active one (`X-Weld-Workspace`,
  `useWorkspaceForRequests()`).

## API

Use the app-api client in each app's `services/app-api.ts`. Every path goes
to one host, the chosen server's API origin (`apiOrigin()` from
`@weldsuite/mobile-platform/api`): one backend serves every module. Which
modules the server runs comes from its `/config.json` (`ApiModuleId`s,
`@weldsuite/app-api-client/schemas/runtime-config`). The endpoints are the
same ones the platform uses; don't add mobile-only routes.

## Commands

From an app folder (or `pnpm --filter <app> <script>`):

```bash
pnpm start          # expo start --dev-client
pnpm ios | android  # native run
pnpm test           # Jest (also test:watch, test:coverage)
pnpm lint
pnpm test:e2e       # Maestro flows in .maestro/, where the app has them
```

Native builds are the manual `mobile-build.yml` workflow (EAS). Nothing ships
OTA updates any more: Global's deploy did, until it was removed on
2026-11-28 (ADR OPS-025), so a JS-only change also needs a build.
