# WeldDrive e2e flows (Maestro)

Black-box flows for the native WeldDrive apps (`apps/ios/Apps/WeldDrive`,
`apps/android/apps/welddrive`). They select on accessibility identifiers,
which are the Android test tags too, so one flow runs on both.

```
config.yaml          # runs everything in flows/
flows/               # one journey per file, numbered
subflows/login.yaml  # WeldID's sign-in page, from a fresh install
```

- `MAESTRO_TEST_EMAIL` / `MAESTRO_TEST_PASSWORD`: a WeldID account on the EU
  test cluster (`app.test.weldsuite.eu`), password sign-in, two-step
  verification off, in one workspace.
- `APP_ID`: `com.weldsuite.welddrive.dev` (the Android debug build, the
  default) or `com.weldsuite.welddrive` (iOS, an Android release build).
- The flows assert English text: run them on a device set to English.

```bash
maestro test apps/mobile-shared/maestro/welddrive --exclude-tags writes  # read-only
maestro test apps/mobile-shared/maestro/welddrive                        # + a folder, made and deleted
```

Uploading isn't covered: the pickers and the camera are the system's own
screens, which differ per device.
