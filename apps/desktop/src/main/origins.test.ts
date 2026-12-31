import { describe, expect, it } from 'vitest';
import { allowsPermission, decideNavigation, type TrustedOrigins } from './origins';

const SERVER = 'https://app.weldsuite.eu';
const OFFLINE = 'file:///app/renderer/offline/index.html';
const trusted: TrustedOrigins = {
  appUrl: SERVER,
  isShellPage: (url) => url.startsWith(OFFLINE),
};

describe('decideNavigation', () => {
  it('keeps the server and the shell’s own pages in the tab', () => {
    for (const url of [`${SERVER}/w/acme/weldcrm`, `${SERVER}/api/x`, `${OFFLINE}?host=x`, `blob:${SERVER}/1`, 'about:blank']) {
      expect(decideNavigation(url, trusted)).toBe('stay');
    }
  });

  it('takes every other website out of it, the sign-in host included', () => {
    for (const url of [
      'https://example.com/',
      'http://app.weldsuite.eu/',
      'https://auth.weldsuite.eu/oauth/v2/authorize',
      'https://github.com/apps/x/installations/new',
      'https://github.com/login?return_to=%2Fapps%2Fx',
    ]) {
      expect(decideNavigation(url, trusted)).toBe('site');
    }
  });

  it('keeps a self-hosted server on plain http in the tab, on its own origin only', () => {
    const own = { ...trusted, appUrl: 'http://localhost:3000' };
    expect(decideNavigation('http://localhost:3000/auth/login', own)).toBe('stay');
    expect(decideNavigation('http://localhost:4000/', own)).toBe('site');
  });

  it('sends identity providers and mail links to the system', () => {
    for (const url of ['https://accounts.google.com/o', 'https://login.microsoftonline.com/common/oauth2', 'mailto:a@example.com', 'tel:+31201234567']) {
      expect(decideNavigation(url, trusted)).toBe('external');
    }
  });

  it('drops what no browser should be handed', () => {
    for (const url of ['file:///etc/passwd', 'data:text/html,x', 'javascript:x()', 'ms-settings:x', 'blob:https://example.com/1', '']) {
      expect(decideNavigation(url, trusted)).toBe('block');
    }
  });
});

describe('allowsPermission', () => {
  const ask = (permission: string, requestingUrl: string, pageUrl = `${SERVER}/w/acme`, externalUrl?: string) =>
    allowsPermission({ permission, requestingUrl, pageUrl, externalUrl }, trusted);

  it('grants the app’s pages what they ask for', () => {
    for (const permission of ['media', 'notifications', 'clipboard-read', 'display-capture']) {
      expect(ask(permission, `${SERVER}/`)).toBe(true);
    }
    expect(ask('notifications', SERVER, '')).toBe(true);
  });

  it('grants nothing else to another origin, frame or page', () => {
    expect(ask('media', 'https://example.com/')).toBe(false);
    expect(ask('media', 'null')).toBe(false);
    expect(ask('media', `${SERVER}/public/user-apps/x/index.html`)).toBe(false);
    expect(ask('notifications', 'https://auth.weldsuite.eu/', 'https://auth.weldsuite.eu/login')).toBe(false);
    expect(ask('media', `${SERVER}/`, 'https://example.com/')).toBe(false);
  });

  it('lets an embedded frame go full screen and copy', () => {
    expect(ask('fullscreen', 'https://video.test/')).toBe(true);
    expect(ask('clipboard-sanitized-write', 'null')).toBe(true);
    expect(ask('fullscreen', 'https://video.test/', 'https://video.test/')).toBe(false);
  });

  it('opens only web, mail and phone links outside', () => {
    expect(ask('openExternal', `${SERVER}/`, undefined, 'tel:+31201234567')).toBe(true);
    expect(ask('openExternal', `${SERVER}/`, undefined, 'ms-settings:x')).toBe(false);
  });
});
