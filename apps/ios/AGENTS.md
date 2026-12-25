# Native iOS apps (`apps/ios`)

Swift and SwiftUI, iOS 17 and later. Read the root `AGENTS.md` first, and
`apps/android/AGENTS.md`: the two platforms are built in step.

- **One feature, both platforms, one PR.** A change to a screen or to the
  core lands in `apps/ios` and `apps/android` together, unless it only exists
  on one platform (an AutoFill extension, a widget).
- **API types are generated, never written by hand.** Change
  `apps/mobile-shared/openapi/<module>.yaml` (and the Rust handler it
  describes), then `pnpm mobile:generate` copies it into `WeldKit`. An app
  maps the generated types to its own models in one file (WeldPass:
  `PassStore.swift`), so a generator rename stays there.
- **Strings live in `apps/mobile-shared/strings`.** Use the generated
  accessors (`CoreStrings`, `PassStrings`), never a string literal on screen.
  `en` and `nl` both.
- **Shared code goes in `WeldKit`**: `WeldCore` has no UI, `WeldUI` no app
  logic. An app target holds its own screens and its own API calls.
- **`Button`, `Picker`, `NavigationLink`, `NavigationStack`, `List`, `Form` and
  `Section` are WeldUI's own** (`Shared/Sources/Controls.swift`, compiled into
  every app). They look and read like SwiftUI's, vibrate under a tap (the
  person can turn that off in Settings) and take the platform's dark theme. So:
  no `UIImpactFeedbackGenerator` or `sensoryFeedback` in an app but `Haptics`
  and `.haptic(…)`, a filled button is `.buttonStyle(.prominent)`, a bordered
  one `.buttonStyle(.soft)`, and a pushed screen or a sheet without a stack
  asks for its page with `.pageSurface()`. `SwiftUI.Button` is the bare one.
- **Colours come from `Tokens`.** `Tokens.Palette.primary` fills a button, a
  switch or a chosen date; an icon or word in it is `Tokens.Palette.ink`, a
  link `inkLink`. In dark mode the primary is blue, those are not. Quiet words
  are `.foregroundStyle(.quiet)` or `.faint`, not `.secondary` or `.tertiary`.
- **The project is generated.** Edit `Project.swift`, never an
  `.xcodeproj`; run `tuist generate`.
- **Swift 5 language mode for now**, with `@MainActor` on everything that
  touches UI or session state.
- **Secrets stay out of state that outlives a screen**: revealed fields live
  in a view's `@State` and are dropped when the scene goes to the background.
  The pasteboard gets secrets `localOnly` with a 30-second expiry.
- **Tests**: XCTest in `WeldKit/Tests` and `Apps/<App>/Tests`. Accessibility
  identifiers double as the Maestro selectors; keep them the same as
  Android's test tags.
- You can't build iOS on Windows: push and let `Native · iOS` compile it, or
  build on the Mac.
