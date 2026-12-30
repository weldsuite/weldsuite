import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseSession, readIcon, readSession, sessionFilePath, visibleBounds, writeSession, type SavedTab, type TabSession } from './tab-session';

const SERVER = 'https://app.weldsuite.eu';
const ICON = 'data:image/png;base64,iVBORw0KGgo=';
const tab = (url: string, extra: object = {}): SavedTab => ({
  kind: 'app',
  source: null,
  group: null,
  url, title: 'People',
  icon: ICON, app: 'weldcrm',
  pinned: false,
  ...extra,
});
const parse = (windows: unknown, extra: object = {}) => parseSession(JSON.stringify({ server: SERVER, windows, ...extra }), SERVER);

let folder: string | null = null;
afterEach(() => {
  if (folder) rmSync(folder, { recursive: true, force: true });
  folder = null;
});

describe('parseSession', () => {
  it('reads back what it wrote', () => {
    folder = mkdtempSync(path.join(tmpdir(), 'weldsuite-tabs-'));
    const file = sessionFilePath(path.join(folder, 'profile'));
    const source = { url: `${SERVER}/weldmail`, title: 'Inbox', app: 'weldmail', messageId: 'msg_1' };
    const web = tab('https://example.com/', { kind: 'web', app: null, group: 'g1', source });
    const session: TabSession = {
      server: SERVER,
      defaultsPinned: true,
      windows: [
        {
          bounds: { x: 1, y: 2, width: 1000, height: 700 },
          maximized: false,
          active: 1,
          tabs: [tab(`${SERVER}/weldmail`, { pinned: true }), web],
          split: { app: 0, web: 1, ratio: 0.4 },
        },
      ],
      groups: [{ id: 'g1', name: 'Acme', color: 'green', record: { type: 'company', id: 'c1', name: 'Acme' }, closedTabs: [web] }],
    };
    writeSession(file, session);
    expect(readSession(file, SERVER)).toEqual(session);
    expect(readSession(file, 'https://other.example.com').windows).toEqual([]);
    expect(readSession(`${file}.missing`, SERVER).windows).toEqual([]);
  });

  it('only opens pages of the server, and home instead of sign-in', () => {
    const [win] = parse([
      { tabs: [tab('https://evil.example/'), tab('file:///etc/passwd'), tab(`${SERVER}/api/x`), tab(`${SERVER}/auth/login?x=1`), null, 7], active: 40 },
    ]).windows;
    expect(win?.tabs.map((t) => t.url)).toEqual([`${SERVER}/`]);
    expect(win?.active).toBe(0);
  });

  it('keeps websites as websites, and nothing else that isn’t the server’s', () => {
    const [win] = parse([
      {
        tabs: [
          tab('http://example.com/a', { kind: 'web', title: '', app: 'weldmail', source: { url: 'https://evil.example/', title: 'x' } }),
          tab('javascript:alert(1)', { kind: 'web' }),
          // A page of the server is an app tab, whatever the file says.
          tab(`${SERVER}/weldcrm`, { kind: 'web' }),
        ],
        split: { app: 0, web: 1 },
      },
    ]).windows;
    expect(win?.tabs).toMatchObject([
      { kind: 'web', url: 'http://example.com/a', title: 'example.com', app: null, source: null },
      { kind: 'app', url: `${SERVER}/weldcrm` },
    ]);
    // The wrong way round.
    expect(win?.split).toBeNull();
  });

  it('drops windows without tabs, and survives a broken file', () => {
    expect(parse([{ tabs: [] }, {}, null]).windows).toEqual([]);
    expect(parse('no').windows).toEqual([]);
    expect(parseSession('{', SERVER).windows).toEqual([]);
    expect(parse([], { defaultsPinned: true }).defaultsPinned).toBe(true);
  });

  it('ignores bounds and names that aren’t any', () => {
    const [win] = parse([{ bounds: { x: 'a' }, tabs: [tab(`${SERVER}/`, { title: 3, app: '../x', icon: 'https://x/y.png' })] }]).windows;
    expect(win).toMatchObject({ bounds: null, maximized: false, tabs: [{ title: 'WeldSuite', app: null, icon: null }] });
  });
});

describe('readIcon', () => {
  it('takes PNG data URLs only', () => {
    expect(readIcon(ICON)).toBe(ICON);
    expect(readIcon('data:image/svg+xml;base64,AAAA')).toBeNull();
    expect(readIcon('data:image/png;base64,AA" onload="x')).toBeNull();
    expect(readIcon(`data:image/png;base64,${'A'.repeat(70_000)}`)).toBeNull();
  });
});

describe('visibleBounds', () => {
  const screens = [{ x: 0, y: 0, width: 1920, height: 1080 }];
  it('keeps a window that can be reached and forgets one that can’t', () => {
    const at = (x: number, y: number) => ({ x, y, width: 1200, height: 800 });
    expect(visibleBounds(at(100, 50), screens)).toEqual(at(100, 50));
    expect(visibleBounds(at(2500, 50), screens)).toBeNull();
    expect(visibleBounds(at(100, 1070), screens)).toBeNull();
    expect(visibleBounds(null, screens)).toBeNull();
  });
});
