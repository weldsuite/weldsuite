# WeldMeet e2e flows (Maestro)

Black-box flows for the native WeldMeet apps (`apps/ios/Apps/WeldMeet`,
`apps/android/apps/weldmeet`). They select on accessibility identifiers,
which are the Android test tags too, so one flow runs on both. They cover
the lists (Upcoming, History, People, Settings), scheduling a meeting and
cancelling it again, starting a meeting and sitting in its room alone, and
leaving a meeting or ending it for everyone.

```
config.yaml          # runs everything in flows/
flows/               # one journey per file, numbered
subflows/login.yaml  # WeldID's sign-in page, from a fresh install
```

- `MAESTRO_TEST_EMAIL` / `MAESTRO_TEST_PASSWORD`: a WeldID account on the EU
  test cluster (`app.test.weldsuite.eu`), password sign-in, two-step
  verification off, in one workspace with WeldMeet (a workspace with a video
  service, or `/config.json` doesn't list WeldMeet).
- `APP_ID`: `com.weldsuite.weldmeet.dev` (the Android debug build, the
  default) or `com.weldsuite.weldmeet` (iOS, an Android release build).
- The room flows need a device with a microphone and camera, or an emulator
  with virtual ones; they grant both when asked.
- The flows assert English text: run them on a device set to English.

```bash
maestro test apps/mobile-shared/maestro/weldmeet --exclude-tags writes   # read-only
maestro test apps/mobile-shared/maestro/weldmeet                         # + meetings it creates and ends
```
