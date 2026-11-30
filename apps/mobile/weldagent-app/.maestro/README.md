# WeldAgent e2e tests (Maestro)

Black-box UI flows that drive the installed app on an Android emulator. Setup
(Maestro, emulator, release build, the Windows build workarounds) is shared by
every Expo app: see [`apps/mobile/MAESTRO.md`](../../MAESTRO.md).
The package ID here is `com.weldsuite.weldagent`.

```
.maestro/
  config.yaml          # runs everything in flows/
  flows/               # one user journey per file, numbered
  subflows/login.yaml
```

## Credentials

`subflows/login.yaml` signs in with `MAESTRO_TEST_EMAIL` /
`MAESTRO_TEST_PASSWORD`: a WeldID account on the **EU test cluster**
(`app.test.weldsuite.eu`, the server development and preview builds start on),
with a password, two-step verification off, and a member of a workspace there.
WeldAgent 2.0 signs in on WeldID's own page in a Chrome tab, so the subflow
fills WeldID's form, not the app's. Export them, or keep them in a gitignored
`.env.e2e` and load it before running.

## Test data

The flow is read-only on purpose: creating an agent syncs it to Anthropic and
chats spend workspace AI credits, so it only opens the screens.

## Run

```bash
pnpm test:e2e                                 # all flows
maestro test .maestro --exclude-tags writes   # read-only flows
```
