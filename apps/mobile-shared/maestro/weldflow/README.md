# WeldFlow e2e flows (Maestro)

Black-box flows for the native WeldFlow apps (`apps/ios/Apps/WeldFlow`,
`apps/android/apps/weldflow`), ported from the Expo app's `.maestro` flows
and extended to the project page, whiteboards, My time and the task timer.
They select on accessibility identifiers, which are the Android test tags
too, so one flow runs on both.

```
config.yaml          # runs everything in flows/
flows/               # one journey per file, numbered
subflows/login.yaml  # WeldID's sign-in page, from a fresh install
```

| Flow | Tags | Needs an account |
| --- | --- | --- |
| `00-launch` | smoke, signed-out | no |
| `01-home` | smoke | yes |
| `02-tabs` | smoke | yes |
| `03-task-lifecycle` | writes | yes (creates a task and leaves it Done) |
| `04-settings` | smoke | yes (signs out at the end) |
| `05-project-and-time` | smoke | yes, and a project |
| `06-timer` | writes | yes (starts a timer and discards it) |

- `MAESTRO_TEST_EMAIL` / `MAESTRO_TEST_PASSWORD`: a WeldID account on the EU
  test cluster (`app.test.weldsuite.eu`), password sign-in, two-step
  verification off, in one workspace with WeldFlow and **at least one
  project it belongs to** (the app can't create projects; make one on the
  web). Its name contains "Maestro": `03-task-lifecycle` picks it in the
  assignee list. `06-timer` needs an open task assigned to it and no timer
  running.
- `APP_ID`: `com.weldsuite.weldflow.dev` (the Android debug build, the
  default) or `com.weldsuite.weldflow` (iOS, an Android release build).
- The flows assert English text: run them on a device set to English.
- Android shows the tab bar on the tab pages only, so the flows go `back`
  there; on iOS they tap the back button, which carries the previous page's
  title ("More", "My tasks").

```bash
maestro test apps/mobile-shared/maestro/weldflow --exclude-tags writes   # read-only
maestro test apps/mobile-shared/maestro/weldflow                         # + a task (left Done) and a discarded timer
```
