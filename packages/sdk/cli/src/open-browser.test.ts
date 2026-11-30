import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { openBrowser } from './open-browser.js';

interface SpawnCall {
  command: string;
  args: readonly string[];
  options: { shell?: boolean | string } | undefined;
}

const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
let calls: SpawnCall[] = [];
let children: EventEmitter[] = [];
let warnings: string[] = [];
let spawnThrows = false;

function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
}

beforeEach(() => {
  calls = [];
  children = [];
  warnings = [];
  spawnThrows = false;
  mock.method(
    childProcess,
    'spawn',
    (command: string, args: readonly string[], options?: { shell?: boolean | string }) => {
      calls.push({ command, args, options });
      if (spawnThrows) throw new Error('spawn EACCES');
      const child = Object.assign(new EventEmitter(), { unref: () => undefined });
      children.push(child);
      return child;
    },
  );
  // `open-browser.ts` imports `spawn` by name; push the mock into the ESM bindings.
  syncBuiltinESMExports();
  mock.method(console, 'warn', (message: string) => {
    warnings.push(message);
  });
});

afterEach(() => {
  mock.restoreAll();
  syncBuiltinESMExports();
  if (realPlatform) Object.defineProperty(process, 'platform', realPlatform);
});

describe('openBrowser', () => {
  it('opens a URL with shell characters on Windows as one argument, without cmd', () => {
    setPlatform('win32');
    const url = 'https://login.example.com/device?code=AB12&calc|whoami^x%PATH%<in>out';

    openBrowser(url);

    assert.equal(calls.length, 1);
    const [call] = calls;
    assert.ok(call);
    assert.match(call.command, /[\\/]System32[\\/]rundll32\.exe$/i);
    assert.doesNotMatch(call.command, /(^|[\\/])cmd(\.exe)?$/i);
    assert.deepEqual(call.args, ['url.dll,FileProtocolHandler', new URL(url).href]);
    assert.ok(!call.args.includes('/c'));
    assert.ok(!call.options?.shell);
    assert.deepEqual(warnings, []);
  });

  it('passes the normalised href', () => {
    setPlatform('win32');
    openBrowser('HTTPS://Example.COM');
    assert.deepEqual(calls[0]?.args, ['url.dll,FileProtocolHandler', 'https://example.com/']);
  });

  it('uses open on macOS and xdg-open elsewhere', () => {
    const url = 'http://localhost:4300/?app=demo&x=1';
    setPlatform('darwin');
    openBrowser(url);
    setPlatform('linux');
    openBrowser(url);
    assert.deepEqual(
      calls.map((call) => [call.command, call.args]),
      [
        ['open', [url]],
        ['xdg-open', [url]],
      ],
    );
  });

  for (const input of [
    'javascript:alert(1)',
    'file:///C:/Windows/System32/calc.exe',
    'ftp://example.com/file',
    'calc.exe',
    '&calc',
    '',
    'http://a"b/',
  ]) {
    it(`refuses ${JSON.stringify(input)} and prints it instead`, () => {
      setPlatform('win32');
      openBrowser(input);
      assert.equal(calls.length, 0);
      assert.equal(warnings.length, 1);
      assert.match(warnings[0] ?? '', /Open this URL/);
    });
  }

  it('prints the URL when the browser cannot be started', () => {
    setPlatform('linux');
    spawnThrows = true;
    openBrowser('https://example.com/a?b=1');
    assert.equal(calls.length, 1);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0] ?? '', /Open this URL:\n {2}https:\/\/example\.com\/a\?b=1$/);
  });

  it('prints the URL when the launcher fails after it started', () => {
    setPlatform('linux');
    openBrowser('https://example.com/a?b=1');
    assert.deepEqual(warnings, []);
    children[0]?.emit('error', new Error('spawn xdg-open ENOENT'));
    assert.equal(warnings.length, 1);
    assert.match(warnings[0] ?? '', /Open this URL:\n {2}https:\/\/example\.com\/a\?b=1$/);
  });
});
