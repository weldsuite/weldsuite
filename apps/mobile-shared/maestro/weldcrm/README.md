# WeldCRM e2e flows (Maestro)

Black-box flows for the native WeldCRM apps (`apps/ios/Apps/WeldCRM`,
`apps/android/apps/weldcrm`). They select on accessibility identifiers,
which are the Android test tags too, so one flow runs on both. They port the
Expo app's flows: Home and the tabs, a task's create / status / edit /
delete, and a person's and a company's create and delete.

```
config.yaml          # runs everything in flows/
flows/               # one journey per file, numbered
subflows/login.yaml  # WeldID's sign-in page, from a fresh install
```

- `MAESTRO_TEST_EMAIL` / `MAESTRO_TEST_PASSWORD`: a WeldID account on the EU
  test cluster (`app.test.weldsuite.eu`), password sign-in, two-step
  verification off, in one workspace with WeldCRM and at least one company.
- `APP_ID`: `com.weldsuite.weldcrm.dev` (the Android debug build, the
  default) or `com.weldsuite.weldcrm` (iOS, an Android release build).
- The flows assert English text: run them on a device set to English.
- `01-home-and-tabs` leaves the More pages with Maestro's `back`, which only
  Android has (as in WeldMail's flows).

```bash
maestro test apps/mobile-shared/maestro/weldcrm --exclude-tags writes   # read-only
maestro test apps/mobile-shared/maestro/weldcrm                         # + creates and deletes records
```
