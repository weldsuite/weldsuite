import { afterEach, describe, expect, it, vi } from 'vitest';
import { setRuntimeConfig } from '@/lib/runtime-config';
import {
  forgetWeldPanelPerson,
  identifyWeldPanel,
  resetWeldPanelForTests,
  setWeldPanelWorkspace,
  startWeldPanel,
  trackWeldPanel,
  weldPanelSettings,
} from './index';

const panel = vi.hoisted(() => ({
  track: vi.fn(),
  identify: vi.fn(),
  reset: vi.fn(),
  group: vi.fn(),
  people: { set: vi.fn() },
  consent: { grant: vi.fn(), revoke: vi.fn() },
}));
const init = vi.hoisted(() => vi.fn(() => panel));
vi.mock('@weldsuite/panel-sdk', () => ({ init }));

const routeTemplateOf = (pathname: string) => (pathname === '/weldcrm/companies/cmp_1' ? '/weldcrm/companies/$companyId' : null);

function configure(env: Record<string, string>) {
  setRuntimeConfig({ apiBaseUrl: 'https://app.example.eu/', env });
}

afterEach(() => {
  resetWeldPanelForTests();
  setRuntimeConfig(null);
  vi.clearAllMocks();
});

describe('weldPanelSettings', () => {
  it('is null when the deployment names no project', () => {
    configure({});
    expect(weldPanelSettings()).toBeNull();
  });

  it("sends to the install's own API origin unless another collector is named", () => {
    configure({ VITE_WELDPANEL_TOKEN: ' wpk_eu ' });
    expect(weldPanelSettings()).toEqual({ token: 'wpk_eu', host: 'https://app.example.eu' });
    configure({ VITE_WELDPANEL_TOKEN: 'wpk_eu', VITE_WELDPANEL_HOST: 'https://panel.example.eu/' });
    expect(weldPanelSettings()).toEqual({ token: 'wpk_eu', host: 'https://panel.example.eu' });
  });
});

describe('startWeldPanel', () => {
  it('does nothing without a project, and calls stay no-ops', async () => {
    configure({});
    startWeldPanel(routeTemplateOf);
    trackWeldPanel('Pricing Viewed');
    identifyWeldPanel({ userId: 'user_1' });
    await vi.dynamicImportSettled();
    expect(init).not.toHaveBeenCalled();
    expect(document.documentElement.hasAttribute('data-panel-mask')).toBe(false);
  });

  it('starts with route templates for pages, no recording, and no text from clicks', async () => {
    configure({ VITE_WELDPANEL_TOKEN: 'wpk_eu' });
    startWeldPanel(routeTemplateOf);
    expect(document.documentElement.hasAttribute('data-panel-mask')).toBe(true);
    await vi.dynamicImportSettled();

    expect(init).toHaveBeenCalledTimes(1);
    const [options] = init.mock.calls[0] as unknown as [
      { token: string; host: string; recording: boolean; redactPage: (page: { url: string; title: string }) => unknown },
    ];
    expect(options).toMatchObject({ token: 'wpk_eu', host: 'https://app.example.eu', recording: false });
    expect(options.redactPage({ url: `${location.origin}/w/acme/weldcrm/companies/cmp_1?q=acme`, title: 'Acme · Companies' })).toEqual({
      url: `${location.origin}/weldcrm/companies/:companyId`,
      title: '/weldcrm/companies/:companyId',
    });
  });

  it('keeps the calls made while the SDK loads, in order', async () => {
    configure({ VITE_WELDPANEL_TOKEN: 'wpk_eu' });
    startWeldPanel(routeTemplateOf);
    identifyWeldPanel({ userId: 'user_1', email: 'ada@example.eu', name: 'Ada Lovelace' });
    setWeldPanelWorkspace({ id: 'ws_1', name: 'Acme' });
    trackWeldPanel('Pricing Viewed', { plan: 'pro' });
    expect(panel.identify).not.toHaveBeenCalled();
    await vi.dynamicImportSettled();

    expect(panel.consent.grant).toHaveBeenCalled();
    expect(panel.identify).toHaveBeenCalledWith('user_1');
    expect(panel.people.set).toHaveBeenCalledWith({ email: 'ada@example.eu', name: 'Ada Lovelace' });
    expect(panel.group).toHaveBeenCalledWith('workspace', 'ws_1', { name: 'Acme' });
    expect(panel.track).toHaveBeenCalledWith('Pricing Viewed', { plan: 'pro' });
    expect(panel.consent.grant.mock.invocationCallOrder[0]).toBeLessThan(panel.identify.mock.invocationCallOrder[0]);
  });

  it('forgets the person and keeps nothing once signed out', async () => {
    configure({ VITE_WELDPANEL_TOKEN: 'wpk_eu' });
    startWeldPanel(routeTemplateOf);
    await vi.dynamicImportSettled();
    forgetWeldPanelPerson();
    expect(panel.reset).toHaveBeenCalled();
    expect(panel.consent.revoke).toHaveBeenCalled();
  });
});
