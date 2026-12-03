# WeldPass e2e flows (Maestro)

Black-box flows for the native WeldPass apps (`apps/ios/Apps/WeldPass`,
`apps/android/apps/weldpass`), ported from the Expo app's `.maestro` flows
when WeldPass's Expo app was deleted. They select on accessibility
identifiers, which are the Android test tags too, so one flow runs on both:
the tabs, adding a login and revealing, copying and deleting it, and the
offline copy.

```
config.yaml            # runs everything in flows/
flows/                 # one journey per file, numbered
subflows/login.yaml    # WeldID's sign-in page, from a fresh install
subflows/unlock.yaml   # the system's lock prompt
```

## Credentials and the device

- `MAESTRO_TEST_EMAIL` / `MAESTRO_TEST_PASSWORD`: a WeldID account on the EU
  test cluster (`app.test.weldsuite.eu`, where debug builds start), password
  sign-in, two-step verification off, in one workspace with WeldPass.
- `MAESTRO_DEVICE_PIN`: the emulator's screen-lock PIN. WeldPass is always
  locked and won't run on a phone without a screen lock, so set a PIN
  (Settings → Security → Screen lock) and leave fingerprints unenrolled: the
  lock prompt is then Android's PIN screen, which the unlock subflow fills.
  On an iOS simulator, enrol Face ID (Features → Face ID → Enrolled) and
  answer each prompt with Features → Face ID → Matching Face.
- `APP_ID`: `com.weldsuite.weldpass.dev` (the Android debug build, the
  default) or `com.weldsuite.weldpass` (iOS, an Android release build).
- The flows assert English text: run them on a device set to English.

## Test data

None needed up front. `02-add-reveal-copy` adds a login with a stamped title
to the personal vault, reveals and copies its password, and deletes it again.

## The offline flow

`03-offline` checks the offline copy (ADR PASS-010) in airplane mode, on
Android only. The copy's key sits behind biometrics, so the emulator needs an
enrolled fingerprint (Settings → Security → Fingerprint), and each biometric
prompt is answered from a second terminal with `adb -e emu finger touch 1`.
With a fingerprint enrolled the lock no longer shows the PIN screen, so run
this flow on its own (`--include-tags offline`), not with the others.

## Run

```bash
maestro test apps/mobile-shared/maestro/weldpass --exclude-tags writes   # read-only
maestro test apps/mobile-shared/maestro/weldpass --exclude-tags offline  # + a login added and deleted
maestro test apps/mobile-shared/maestro/weldpass --include-tags offline  # airplane mode, see above
```
