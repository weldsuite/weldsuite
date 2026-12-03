# WeldAgent e2e flows (Maestro)

Black-box flows for the native WeldAgent apps (`apps/ios/Apps/WeldAgent`,
`apps/android/apps/weldagent`). They select on accessibility identifiers,
which are the Android test tags too, so one flow runs on both. They port the
Expo app's one flow (Home, Agents, Activity, Credits and the new-agent form),
and add Settings and the new-chat tab.

```
config.yaml          # runs everything in flows/
flows/               # one journey per file, numbered
subflows/login.yaml  # WeldID's sign-in page, from a fresh install
```

- `MAESTRO_TEST_EMAIL` / `MAESTRO_TEST_PASSWORD`: a WeldID account on the EU
  test cluster (`app.test.weldsuite.eu`), password sign-in, two-step
  verification off, in one workspace with WeldAgent.
- `APP_ID`: `com.weldsuite.weldagent.dev` (the Android debug build, the
  default) or `com.weldsuite.weldagent` (iOS, an Android release build).
- The flows assert English text: run them on a device set to English.
- Read-only on purpose: creating an agent changes the workspace and a chat
  spends the workspace's AI credits.

```bash
maestro test apps/mobile-shared/maestro/weldagent
```
