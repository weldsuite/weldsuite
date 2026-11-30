# WeldFlow e2e tests (Maestro)

Black-box UI flows that drive the installed app on an Android emulator (or iOS
simulator on a Mac). Setup, the release build and the Windows build
workarounds are shared by every Expo app: see
[`apps/mobile/MAESTRO.md`](../../MAESTRO.md).
The package ID here is `com.weldsuite.weldflow`.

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
WeldFlow 2.0 signs in on WeldID's own page in a Chrome tab, so the subflow
fills WeldID's form, not the app's. Export them, or keep them in a gitignored
`.env.e2e` and load it before running.

## Test data

The test user (`MAESTRO_TEST_EMAIL` / `MAESTRO_TEST_PASSWORD`) needs a
workspace with WeldFlow and **at least one project it belongs to**. The app
can't create projects; make one on the web. `03-task-lifecycle` creates one
task per run (title `E2E task <timestamp>`), assigns it to the test user and
leaves it Done, so it never piles up in the Open lists.

## Run

```bash
pnpm test:e2e                                         # all flows
maestro test .maestro/flows/03-task-lifecycle.yaml    # one flow
maestro test .maestro --exclude-tags writes           # read-only flows
```
