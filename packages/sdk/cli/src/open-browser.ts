/**
 * Open a URL in the system browser (best-effort). Prints the URL if it can't.
 *
 * Only http(s) URLs are opened, and never through a shell: on Windows,
 * `cmd /c start` would read `&`, `|`, `^`, `<`, `>` and `%` in the URL as
 * shell syntax, so a URL from a server could run commands. Windows gets
 * `rundll32 url.dll,FileProtocolHandler`, which hands the URL to
 * `ShellExecute` (the default browser) without a shell in between.
 */

import { spawn } from 'node:child_process';
import { win32 } from 'node:path';
import { warn } from './log.js';

/**
 * The normalised href of an http(s) URL, or null for anything else. The href
 * is percent-encoded, so it holds no spaces or quotes, except a host such as
 * `a"b` that the URL parser lets through: that one is refused as well.
 */
export function browserUrl(input: string): string | null {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (/[\s"]/.test(url.href)) return null;
  return url.href;
}

/** `rundll32.exe` from System32, so a same-named file in the working directory can't stand in. */
function rundll32Path(): string {
  const systemRoot = process.env.SystemRoot ?? process.env.windir ?? String.raw`C:\Windows`;
  return win32.join(systemRoot, 'System32', 'rundll32.exe');
}

export function openBrowser(url: string): void {
  const fallback = (): void => {
    warn(`Could not open a browser automatically. Open this URL:\n  ${url}`);
  };

  const href = browserUrl(url);
  if (href === null) {
    fallback();
    return;
  }

  let command: string;
  let args: string[];

  if (process.platform === 'darwin') {
    command = 'open';
    args = [href];
  } else if (process.platform === 'win32') {
    command = rundll32Path();
    args = ['url.dll,FileProtocolHandler', href];
  } else {
    command = 'xdg-open';
    args = [href];
  }

  try {
    const child = spawn(command, args, {
      stdio: 'ignore',
      detached: true,
      windowsHide: true,
      shell: false,
    });
    child.on('error', fallback);
    child.unref();
  } catch {
    fallback();
  }
}
