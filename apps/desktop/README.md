# desktop

Electron shell around the platform SPA. One codebase: the desktop app loads the
live platform web app and layers native integrations on top (tabs and windows,
screen share, tray, OS notifications, deep links, auto-update, badge count).

## Stack

- Electron 42 + electron-vite (dev loop) + electron-builder (packaging)
- Ships Chromium → identical `getDisplayMedia` behavior across OS
- Auto-update via `electron-updater` (generic provider at
  `https://downloads.weldsuite.eu`, set in `electron-builder.yml`)
- Deep-link scheme: `weldsuite://…`

## Servers

The shell opens **WeldSuite EU** (`https://app.weldsuite.eu`) unless someone
picked another server (`src/main/server.ts`):

1. `DESKTOP_APP_URL`, for development (any origin; the server can't be changed
   in the app then);
2. the server picked under **Change server…**, kept in `server.json` in the
   user data folder;
3. `http://localhost:3000` under `pnpm dev`;
4. WeldSuite EU.

**Change server…** is in the tray menu, the macOS app menu, Settings →
Desktop in the platform (`openServerSettings` on the bridge) and on the
can't-reach page. It opens a window of the shell's own (`src/renderer/server`,
with its own preload) where a person picks WeldSuite EU or types another
server's address: a self-hosted install or a test cluster. The shell keeps an
address only after its `/config.json` answers with an OIDC issuer, which
Global's app (`app.weldsuite.org`, being retired) doesn't, so it is refused.
No page can change the server: the window's IPC answers that window only, and
`server.json` is outside the settings the page writes.

When the server doesn't answer (offline, DNS, TLS), the view shows
`src/renderer/offline` instead of an empty window: **Try again**, **Change
server…**, and a retry as soon as the machine is back online. Both pages are
in English and Dutch, by the system language (`src/renderer/shared/strings.ts`;
the words of the tray, the menus and the title bar are in
`src/main/strings.ts`).

## Tabs and windows

Every tab is a `WebContentsView` with its own copy of the platform; a window
(`src/main/shell-window.ts`) shows one of them below its title bar
(`src/renderer/titlebar`), which is the window's own web contents and only
draws the state main sends it. `src/main/index.ts` holds the windows.

- A tab loads when it's first shown. The open windows and tabs are kept in
  `tabs.json` in the user data folder (`src/main/tab-session.ts`), for the
  server they were opened on; changing the server starts with one fresh tab.
- A pinned tab is an icon at the start of the strip, and can't be closed until
  it's unpinned. A new install starts with Mail and Chat pinned, as far as the
  workspace has them; a page offers them once (`tabs.pinDefaults`).
- A link the page opens in a new window (`target=_blank`, middle click) becomes
  a tab: one of the platform when it's a page of the server, and a website tab
  otherwise (`src/main/links.ts`, "Websites" below). Signing in to WeldSuite
  stays in the system browser.
- A platform tab only shows pages of the server. When it is sent to another site
  (connecting an account), that opens in a website tab and the way back ends in
  the tab it started from; identity providers such as Google and mail links open
  in the system browser. The bridge answers the server's own pages (a few window
  things also from the can't-reach page), and only they get permissions such as
  the camera; a frame inside one of them may only go full screen and copy
  (`src/main/origins.ts`).
- A tab asks before it closes when its page has unsaved work (`beforeunload`).
- Dragging a tab reorders it, and dropping it outside the window gives it a
  window of its own.

| | Windows, Linux | macOS |
|---|---|---|
| New tab, new window | Ctrl+T, Ctrl+N | ⌘T, ⌘N |
| Close tab, reopen it | Ctrl+W, Ctrl+Shift+T | ⌘W, ⇧⌘T |
| Next, previous tab | Ctrl+Tab, Ctrl+Shift+Tab | ⌃Tab, ⌃⇧Tab |
| First to eighth tab, last tab | Ctrl+1 to 8, Ctrl+9 | ⌘1 to 8, ⌘9 |
| Address of a website | Ctrl+L | ⌘L |

The shell takes these before the page sees them, as a browser does. Reload,
zoom, back and forward go to the page first, so WeldSheets keeps its own
Ctrl+R (`src/shared/shortcuts.ts`). macOS has them in its menu bar
(`src/main/menus.ts`).

A tab's menu and the list of all tabs have WeldSuite's own look: a see-through
page over the window draws them (`src/renderer/menu`, `src/main/menu-layer.ts`),
in the style of `@weldsuite/ui`'s context menu. The menu inside a page (copy,
spelling) is the system's.

The title bar's colours come from the page (`--shell-chrome`,
`src/main/theme.ts`), so it follows the theme picked in WeldSuite. The page
tells the shell about its tab through `tabs.update` on the bridge: the app and
its icon, what's unread and where the app rail ends. Until a page has, and on
one that doesn't (sign-in, the can't-reach page), the title bar shows back,
forward and reload itself. The platform's side is `lib/desktop-chrome.ts` and
`components/desktop/desktop-tab-bridge.tsx`: it puts
`data-desktop="windows|mac"` on `<html>`, which carries the system font, the
lower rows and header, and the `desktop:` variants.

## Websites

A link to another website opens in a website tab, next to the page it's on, or
in the person's own browser (Settings, "Links to websites"; `linksOpen` in
`src/main/settings.ts`). `src/main/web-pages.ts` has the rules, without
Electron, so they're tested on their own:

- Sign-in, payment and meeting pages always go to the person's own browser,
  which has their passwords and extensions.
- An address that looks like another one (mixed alphabets, a name before `@`, a
  bare IP address) shows a warning before it opens and in the address bar.
- Only `http:` and `https:` open at all.
- What someone types in the address field and isn't an address (`typedAddress`)
  is looked up in Google (`searchAddress`). File paths, scripts and e-mail links
  aren't sent.

A website never gets the bridge: `src/main/web-view.ts` makes its view without a
preload, sandboxed, in a session of its own (`persist:web`,
`src/main/web-session.ts`), so it doesn't share cookies with WeldSuite, and
permissions such as the camera and notifications are refused. The row with its
address is part of the title bar (`src/renderer/titlebar/browser.ts`), out of the
website's reach.

`src/main/browser.ts` runs what goes on around a website:

- **The panel** at the right is a page of the platform (`/browser-panel`), which
  names it through `tabs.update({ panelUrl })`. Only that page may ask for the
  text of a website, a PDF of it, or fill in a login
  (`weldsuiteDesktop.browser.panel`); other pages and tabs get nothing. The text
  is read in an isolated world (`src/main/page-text.ts`). A login is only filled
  in while the tab is still on the origin the panel names, with the code the
  WeldPass extension uses (`packages/domains/weldpass-fill`).
- **Tab groups** (`src/main/tab-groups.ts`) keep the tabs of a customer or
  project together. They're in `tabs.json` with the tabs. A colleague gets one
  as a link to `/shared-tabs`, with the addresses after the `#`, so no server
  sees them; nothing opens before they press the button there.

`src/main/areas.ts` works out where the page, the page beside it, the panel and
the address row go.

## Dev

```bash
# Start platform (port 3000) in another shell:
pnpm --filter platform dev

# Start desktop shell pointing at localhost:3000
pnpm --filter desktop dev
```

Point it at another server with `DESKTOP_APP_URL`:

```bash
DESKTOP_APP_URL=https://app.test.weldsuite.eu pnpm --filter desktop dev
```

## Package

```bash
pnpm --filter desktop package:win     # NSIS installer (x64 + arm64)
pnpm --filter desktop package:mac     # DMG + zip (universal)
pnpm --filter desktop package:linux   # AppImage + deb
pnpm --filter desktop package:store   # Microsoft Store .appx (x64 + arm64), see below
```

Artifacts land in `release/`.

## Icons

Drop these before packaging:

- `assets/icon.ico` (Windows, 256×256 multi-size)
- `assets/icon.icns` (macOS)
- `assets/icon.png` (Linux, 512×512)
- `resources/trayTemplate.png` (tray; macOS expects a template image, black
  with alpha, `@2x` variant recommended)
- `assets/appx/*` (the Microsoft Store package's tiles and logos), made from
  `assets/icon.png` by `pnpm --filter desktop icons:store`

## Platform-side integration

The preload script exposes `window.weldsuiteDesktop` when running inside the
shell. The platform app should feature-detect and fall back gracefully:

```ts
if (window.weldsuiteDesktop?.isDesktop) {
  await window.weldsuiteDesktop.setBadgeCount(unreadCount);
}
```

Typings live at `apps/web/platform/types/weldsuite-desktop.d.ts` and must stay
in lockstep with `src/preload/index.ts`.

Sign-in goes through the system browser over OIDC, with a loopback redirect to
`src/main/loopback-sign-in.ts` (`oidcSignIn` on the bridge, 0.3.0 and later;
[`docs/auth-handoff.md`](docs/auth-handoff.md)).
`pnpm --filter desktop test` runs the main process's unit tests.

The platform is served live, so it also runs inside **every shell already
installed**, including ones older than the preload you're editing. A bridge
method added after a shell release must be optional in the platform typings
and feature-detected before use (`typeof desktop?.foo === 'function'`);
calling a missing one from a root-level component leaves the whole app on the
"Something went wrong" screen. Bump `version` in `package.json` for every
release too: electron-updater only offers an update to a higher version, so a
release with an unchanged version never reaches existing installs.

## Screen sharing (WeldMeet / WeldChat)

The call SDK (RealtimeKit) calls `getDisplayMedia()` **itself** inside
`enableScreenShare()`, so the platform never sees the request and can't wrap
it. The shell intercepts it instead, in `setDisplayMediaRequestHandler`:

1. User clicks "Share screen"; the SDK calls `getDisplayMedia()`
2. **macOS 15+ / Wayland**: `useSystemPicker: true` routes the request to the
   OS picker and the shell's handler never runs. Nothing else to do.
3. **Everywhere else** (Windows, older macOS, X11): Electron invokes the
   handler. It enumerates sources and asks the app to choose one, over IPC.
4. The platform's `<DesktopSourcePicker />` (mounted in
   `apps/web/platform/src/routes/__root.tsx`) renders the modal and replies
   with a source id — or `null` to cancel.
5. The shell resolves the capture request with the matching source.

**Anything other than an explicit choice denies the request**: no picker
mounted, a cancel, an unknown source id, or a 2-minute timeout. `callback({})`
makes `getDisplayMedia` reject exactly as a cancelled browser picker does,
which the call contexts already handle.

Never auto-select a source in that handler. It runs *before* any consent UI,
so picking one starts capturing the user's screen without asking — which is
what the old `sources[0]` fallback did on every non-macOS machine.

`getDesktopSources()` stays on the bridge for callers that want to enumerate
sources themselves; the picker flow above does not use it.

On macOS the first attempt triggers the system Screen Recording permission
prompt, make sure the app is signed + notarized or the permission will not
persist across restarts.

## Code signing

- **Windows**: set `CSC_LINK` + `CSC_KEY_PASSWORD` env vars (base64 PFX + pass)
  or configure `certificateFile` in `electron-builder.yml`.
- **macOS**: set `CSC_LINK` + `CSC_KEY_PASSWORD` for the Developer ID cert, and
  `APPLE_ID` + `APPLE_APP_SPECIFIC_PASSWORD` + `APPLE_TEAM_ID` for notarization.

## Releases and auto-update

Every build, whatever server it opens, reads its updates from
`https://downloads.weldsuite.eu` (`latest.yml`, `latest-mac.yml`), and the
marketing site links the stable `download/WeldSuite-Setup.exe` and
`download/WeldSuite.dmg` there. The host is the EU cluster's route to the
Hetzner bucket `weldsuite-desktop-downloads`, which lives in a Hetzner project
of its own so its upload keys reach nothing else.

To release: bump `version` in `package.json`, merge, then run the
**Release Desktop** workflow (`.github/workflows/release-desktop.yml`) with
**publish** on. It builds macOS and Windows, uploads the versioned files, then
the manifests, then the `download/` aliases, and checks the public feed serves
the new version. Unchecked, it's a dry run whose files are attached to the run.

An installed app looks for an update when it starts and every four hours
while it runs, also soon after the computer wakes up
(`src/main/update-checks.ts`). It downloads an update in the background, shows
a notification, and installs it when the app quits ("Quit" in the tray: closing
the window only hides it). It stops looking for the rest of the run once an
update is downloaded, or once it refused one whose signature doesn't match
`publisherName`. "Check for updates" in the tray (and the macOS app menu) looks
right away.

Builds before 0.3.0 opened Global and read `https://downloads.weldsuite.org`,
which now serves the same bucket, so they get the same releases.

## Microsoft Store

The Windows app is also in the Microsoft Store, which signs it, so it installs
without a SmartScreen warning (ADR FE-023). The installer on
downloads.weldsuite.eu stays unsigned.

- **Package**: an MSIX/AppX made by the `appx` target (`electron-builder.yml`).
  Microsoft signs it when it's submitted; the Store updates it, so a Store
  install (`process.windowsStore`) doesn't read the update feed, has no
  "Check for updates", and doesn't offer launch at login (Windows keeps an
  MSIX package's login item in its manifest; the platform hides the setting,
  from `getAppInfo().windowsStore`). The `weldsuite://` handler is in the
  manifest.
- **Identity**: Partner Center gives the app's package identity (the app's
  Product identity page: Package/Identity/Name, Package/Identity/Publisher,
  Package/Properties/PublisherDisplayName). Set them as the repository
  variables `WINDOWS_STORE_IDENTITY_NAME`, `WINDOWS_STORE_PUBLISHER` and
  `WINDOWS_STORE_PUBLISHER_DISPLAY_NAME`; Release Desktop's Windows build then
  also makes the Store package, as the run's `microsoft-store` artifact.
- **Submitting**: in Partner Center, a new submission for the app, the two
  `.appx` (x64, arm64) under Packages, a listing in English and Dutch (the
  package declares both). The first one also asks why the app needs
  `runFullTrust` (it's a desktop app). Each submission needs a higher version
  than the last.
- **Locally**: `package:store` needs the identity on the command line and the
  Windows SDK's tools, because the `makeappx` in electron-builder's own tool
  bundles doesn't start on current Windows:

  ```powershell
  $env:ELECTRON_BUILDER_WINDOWS_KITS_PATH = 'C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64'
  pnpm --filter desktop package:store -c.appx.identityName=<name> -c.appx.publisher=<CN=…> -c.appx.publisherDisplayName=<name>
  ```

  Windows installs an unsigned package only with Developer Mode on; Partner
  Center's own test flight is the other way to try one.
