# WeldSocial e2e tests (Maestro)

Black-box UI flows that drive the installed app on an Android emulator. Setup
(Maestro, emulator, release build, the Windows build workarounds) is shared by
every Expo app: see [`apps/mobile/MAESTRO.md`](../../MAESTRO.md).
The package ID here is `com.weldsuite.weldsocial`.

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
WeldSocial 2.0 signs in on WeldID's own page in a Chrome tab, so the subflow
fills WeldID's form, not the app's. Export them, or keep them in a gitignored
`.env.e2e` and load it before running.

## Test data

No data or connected social accounts are needed. `02-draft` saves a draft
post (nothing is published) and deletes it again.

## Run

```bash
pnpm test:e2e                                 # all flows
maestro test .maestro --exclude-tags writes   # read-only flows
```
