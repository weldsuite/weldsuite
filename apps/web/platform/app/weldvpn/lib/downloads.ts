/**
 * The WeldVPN program (`apps/vpn`), built by `.github/workflows/release-weldvpn.yml`.
 * The `weldvpn` release always holds the newest one.
 */
const RELEASE = 'https://github.com/weldsuite/weldsuite/releases/download/weldvpn';

export const SYSTEMS = ['windows', 'mac', 'linux'] as const;
export type System = (typeof SYSTEMS)[number];

export const WINDOWS_DOWNLOAD = `${RELEASE}/weldvpn-windows-amd64.exe`;

/**
 * Downloads and starts WeldVPN on a Mac or on Linux, for the processor it runs
 * on. A command rather than a link: a Mac refuses an unsigned program that a
 * browser downloaded.
 */
export function startCommand(system: Exclude<System, 'windows'>): string {
  const file = `weldvpn-${system === 'mac' ? 'darwin' : 'linux'}-$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/')`;
  return `curl -fL "${RELEASE}/${file}" -o weldvpn && chmod +x weldvpn && sudo ./weldvpn`;
}

/** The system of the computer this page is open on. */
export function thisSystem(userAgent = navigator.userAgent): System {
  if (/Mac/.test(userAgent)) return 'mac';
  return /Linux|X11/.test(userAgent) && !/Android/.test(userAgent) ? 'linux' : 'windows';
}
