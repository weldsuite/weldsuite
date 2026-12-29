import { describe, expect, it } from 'vitest';
import type { InstalledApp } from '@/lib/api/apps';
import { WELDAGENT_RAIL_CODE, orderRailApps, railAppHref, railIconInactiveClass, rememberRailAppCodes, withAgentRailApp } from './rail-apps';

function installed(appCode: string, displayOrder: number): InstalledApp {
  return {
    id: `wsa_${appCode}`,
    workspaceId: 'ws_1',
    appCode,
    name: appCode,
    status: 'active',
    installedAt: '2026-01-01T00:00:00.000Z',
    displayOrder,
    appType: 'system',
  };
}

describe('railIconInactiveClass', () => {
  it('turns the logos into one silhouette in dark mode, but not a WeldApp its own image', () => {
    expect(railIconInactiveClass('system')).toContain('dark:invert');
    expect(railIconInactiveClass()).toContain('dark:invert');
    expect(railIconInactiveClass('user')).not.toContain('dark:invert');
    expect(railIconInactiveClass('user')).toContain('grayscale');
  });
});

describe('railAppHref', () => {
  it('sends WeldAgent to /agents', () => {
    expect(railAppHref(WELDAGENT_RAIL_CODE)).toBe('/agents');
    expect(railAppHref(WELDAGENT_RAIL_CODE, 'system')).toBe('/agents');
  });

  it('hosts WeldApps under /apps and WeldObjects under /objects', () => {
    expect(railAppHref('my-app', 'user')).toBe('/apps/my-app');
    expect(railAppHref('fleet', 'object')).toBe('/objects/fleet');
  });

  it('gives first-party apps their own top-level route', () => {
    expect(railAppHref('weldcrm', 'system')).toBe('/weldcrm');
    expect(railAppHref('weldmail')).toBe('/weldmail');
  });
});

describe('withAgentRailApp', () => {
  const apps = [installed('weldcrm', 0), installed('weldmail', 1)];

  it('adds WeldAgent after the installed apps when the edition offers it', () => {
    const rail = withAgentRailApp(apps, { offered: true, name: 'AI Agents' });

    expect(rail.map((a) => a.appCode)).toEqual(['weldcrm', 'weldmail', WELDAGENT_RAIL_CODE]);
    expect(rail[2]).toMatchObject({ name: 'AI Agents', displayOrder: 2, appType: 'system', status: 'active' });
  });

  it('leaves the list alone when the edition has no agent module', () => {
    expect(withAgentRailApp(apps, { offered: false, name: 'AI Agents' })).toBe(apps);
  });

  it('never adds WeldAgent twice', () => {
    const withAgent = [...apps, installed(WELDAGENT_RAIL_CODE, 2)];
    expect(withAgentRailApp(withAgent, { offered: true, name: 'AI Agents' })).toBe(withAgent);
  });
});

describe('rememberRailAppCodes', () => {
  const crm = installed('weldcrm', 0);
  const mail = installed('weldmail', 1);
  const chat = installed('weldchat', 2);

  it('puts a new WeldAgent after the installed apps', () => {
    expect(rememberRailAppCodes([], [crm, mail], true)).toEqual(['weldcrm', 'weldmail', WELDAGENT_RAIL_CODE]);
    // A saved order from before WeldAgent was in the rail.
    expect(rememberRailAppCodes(['weldmail', 'weldcrm'], [crm, mail], true)).toEqual([
      'weldmail',
      'weldcrm',
      WELDAGENT_RAIL_CODE,
    ]);
  });

  it('keeps WeldAgent above apps installed after it', () => {
    const known = rememberRailAppCodes([], [crm, mail], true);
    expect(rememberRailAppCodes(known, [crm, mail, chat], true)).toEqual([
      'weldcrm',
      'weldmail',
      WELDAGENT_RAIL_CODE,
      'weldchat',
    ]);
  });

  it('keeps WeldAgent where the user dragged it', () => {
    expect(rememberRailAppCodes([WELDAGENT_RAIL_CODE, 'weldcrm', 'weldmail'], [crm, mail, chat], true)).toEqual([
      WELDAGENT_RAIL_CODE,
      'weldcrm',
      'weldmail',
      'weldchat',
    ]);
  });

  it('leaves WeldAgent out when the edition has no agent module', () => {
    expect(rememberRailAppCodes([], [crm, mail], false)).toEqual(['weldcrm', 'weldmail']);
  });
});

describe('orderRailApps', () => {
  const agent = { offered: true, name: 'AI Agents' };
  const rail = [installed('weldcrm', 0), installed('weldmail', 1), installed('weldchat', 2)];
  const order = (saved: string[] | null) => orderRailApps(rail, saved, agent).map((a) => a.appCode);

  it('shows the saved order, WeldAgent included, with apps installed since below it', () => {
    expect(order(['weldcrm', WELDAGENT_RAIL_CODE, 'weldmail'])).toEqual([
      'weldcrm',
      WELDAGENT_RAIL_CODE,
      'weldmail',
      'weldchat',
    ]);
  });

  it('shows the server order and then WeldAgent when the user never reordered', () => {
    expect(order(null)).toEqual(['weldcrm', 'weldmail', 'weldchat', WELDAGENT_RAIL_CODE]);
  });
});
