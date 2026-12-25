# Runtime resources

Files here are copied into the packaged app and resolvable via
`process.resourcesPath`.

Required before packaging:

- `icon.ico` (Windows) and `icon.png` (Linux), the app icon for the windows,
  the taskbar and the tray. The same image as `assets/icon.ico` and
  `assets/icon.png`; `pnpm icons` writes both.
- `trayTemplate.png`, the macOS menu bar icon only. macOS expects a
  template image (black + alpha). Recommended: 16×16 and 32×32 (`trayTemplate@2x.png`).
