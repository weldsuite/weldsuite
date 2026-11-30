# WeldStash e2e tests (Maestro)

Black-box UI flows that drive the installed app on an Android emulator. Setup
(Maestro, emulator, release build, the Windows build workarounds) is shared by
every Expo app: see [`apps/mobile/MAESTRO.md`](../../MAESTRO.md).
The package ID here is `com.weldsuite.weldstash`.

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
WeldStash 2.0 signs in on WeldID's own page in a Chrome tab, so the subflow
fills WeldID's form, not the app's. Export them, or keep them in a gitignored
`.env.e2e` and load it before running.

## Test data

No data is needed up front. `02-stock` looks up "E2E Widget" (barcode
`8712345678906`) and creates it, plus "E2E Warehouse", on the first run. Each
run adds 1 and removes 1, so stock stays the same.

## Run

```bash
pnpm test:e2e                                 # all flows
maestro test .maestro --exclude-tags writes   # read-only flows
```
