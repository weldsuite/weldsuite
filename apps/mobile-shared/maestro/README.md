# E2E tests for the native apps (Maestro)

Black-box UI flows that drive an installed app on an Android emulator or an
iOS simulator. Flows select on accessibility identifiers, which are the
Android test tags too, so one flow runs on both platforms. Each app keeps its
flows in its own folder here, with a README for what is specific to it
(application id, test data):

```
<app code>/
  config.yaml          # runs everything in flows/
  flows/               # one user journey per file, numbered
  subflows/login.yaml  # WeldID's sign-in page, from a fresh install
```

## One-time setup

1. **Maestro CLI** (needs Java 17+): download `maestro.zip` from the
   [releases](https://github.com/mobile-dev-inc/Maestro/releases), unzip, put
   `maestro/bin` on PATH. Check with `maestro --version`.
2. **Android**: the SDK's `platform-tools` and `emulator` on PATH, and a
   Pixel AVD on **API 35 or 36**. Maestro's on-device driver dies on the
   API 37 preview images (`Device server died during 'viewHierarchy'`). If the
   emulator crashes as soon as a WebView opens (`Unhandled Vulkan structure
   type` in its log), start it with `-gpu swiftshader_indirect`.
3. **iOS** (a Mac): a booted simulator with the app installed from Xcode
   (`apps/ios/README.md`).
4. **Test user**: a WeldID account on the EU *test* install
   (`app.test.weldsuite.eu`), password sign-in, two-step verification off, in
   a workspace that has the app's module. Maestro picks up `MAESTRO_*`
   variables on its own:

   ```bash
   export MAESTRO_TEST_EMAIL=...
   export MAESTRO_TEST_PASSWORD=...
   ```

## Build and install an app

```bash
cd apps/android
./gradlew :apps:<app code>:installDebug   # on a running emulator
```

The debug build's application id ends in `.dev`
(`com.weldsuite.<app code>.dev`); pass it as `APP_ID` when an app's flows
default to something else.

## Run

From the repository root:

```bash
maestro test apps/mobile-shared/maestro/<app code>                 # all flows
maestro test apps/mobile-shared/maestro/<app code>/flows/<flow>.yaml
maestro studio                                                      # inspect the screen, try commands
```

## Writing flows

- Give anything a flow taps or asserts on an accessibility identifier
  (`accessibilityIdentifier` in SwiftUI, `testTag` in Compose), the same on
  both platforms; text breaks when the copy or the language changes. Naming:
  `<screen>-<element>`, e.g. `compose-send`, `inbox-row`.
- Every flow starts with `runFlow: ../subflows/login.yaml` (fresh install,
  signed in, first screen visible), so flows don't depend on each other.
- Flows must not change shared data on the test account unless they clean up
  after themselves; tag the ones that write with `writes`, so
  `--exclude-tags writes` runs the read-only set.
