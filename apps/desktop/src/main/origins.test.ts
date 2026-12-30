import { describe, expect, it } from 'vitest';
import { allowsPermission, decideNavigation, isSignInPage, type TrustedOrigins } from './origins';

const SERVER = 'https://app.weldsuite.eu';
const OFFLINE = 'file:///app/renderer/offline/index.html';
const trusted: TrustedOrigins = {
  appUrl: SERVER,
  signInOrigin: 'https://auth.weldsuite.eu',
  isShellPage: (url) => url.startsWith(OFFLINE),
};

describe('decideNavigation', () => {
  it('keeps the server, its sign-in host and the shell’s own pages in the window', () => {
    for (const url of [`${SERVER}/w/acme/weldcrm`, `${SERVER}/api/x`, 'https://auth.weldsuite.eu/oauth/v2/authorize', `${OFFLINE}?host=x`, `blob:${SERVER}/1`]) {
      expect(decideNavigation(url, trusted)).toBe('stay');
    }
  });

  it('keeps other https pages in the tab, for OAuth connections and checkouts', () => {
    for (const url of ['https://example.com/', 'https://checkout.example.com/pay', 'https://github.com/apps/x/installations/new', 'https://github.com/login?return_to=%2Fapps%2Fx']) {
      expect(decideNavigation(url, trusted)).toBe('stay');
    }
  });

  it('keeps a self-hosted server on plain http in the window, on its own origin only', () => {
    const own = { ...trusted, appUrl: 'http://localhost:3000', signInOrigin: null };
    expect(decideNavigation('http://localhost:3000/auth/login', own)).toBe('stay');
    expect(decideNavigation('http://localhost:4000/', own)).toBe('external');
  });

  it('sends identity providers, plain http and mail links to the system browser', () => {
    for (const url of ['http://app.weldsuite.eu/', 'http://example.com/', 'https://accounts.google.com/o', 'https://login.microsoftonline.com/common/oauth2', 'mailto:a@example.com']) {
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

describe('isSignInPage', () => {
  it('matches the issuer’s origin only', () => {
    expect(isSignInPage('https://auth.weldsuite.eu/login', trusted)).toBe(true);
    expect(isSignInPage(`${SERVER}/`, trusted)).toBe(false);
    expect(isSignInPage('https://auth.weldsuite.eu/', { ...trusted, signInOrigin: null })).toBe(false);
  });
});
