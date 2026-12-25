import { describe, expect, it } from 'vitest';
import { classifyWindowOpen, isAppPage, isExternalUrl, tabForLink } from './links';

const SERVER = 'https://app.weldsuite.eu';
const open = (url: string, disposition = 'foreground-tab', features = '') => classifyWindowOpen({ url, disposition, features }, SERVER);

describe('classifyWindowOpen', () => {
  it('opens the platform’s own pages as tabs', () => {
    const url = `${SERVER}/w/acme/weldcrm/people`;
    expect(open(url)).toEqual({ kind: 'tab', url, background: false });
    expect(open(url, 'background-tab')).toEqual({ kind: 'tab', url, background: true });
    expect(open(url, 'new-window')).toEqual({ kind: 'window', url, popup: false });
    expect(open(url, 'new-window', 'popup=yes,width=1200')).toEqual({ kind: 'window', url, popup: true });
  });

  it('sends the backend’s paths and other sites to the browser', () => {
    for (const url of [`${SERVER}/api/files/1`, `${SERVER}/public/x`, `${SERVER}/v1`, 'https://example.com/', 'mailto:a@example.com']) {
      expect(open(url)).toEqual({ kind: 'external', url });
    }
    expect(isAppPage(`${SERVER}/apiary`, SERVER)).toBe(true);
  });

  it('refuses what no browser should be handed', () => {
    for (const url of ['about:blank', 'file:///etc/passwd', 'javascript:alert(1)', 'ms-settings:x', `blob:${SERVER}/1`, '']) {
      expect(open(url)).toEqual({ kind: 'none' });
      expect(isExternalUrl(url)).toBe(false);
    }
  });
});

describe('tabForLink', () => {
  const crm = { url: `${SERVER}/w/acme/weldcrm/people`, pinned: false };
  const chat = { url: `${SERVER}/w/acme/weldchat`, pinned: false };
  const pinnedChat = { url: `${SERVER}/w/acme/weldchat/room/2`, pinned: true };

  it('picks the tab in the link’s app, a pinned one first', () => {
    expect(tabForLink('/weldchat/room/1', [crm, chat, pinnedChat], SERVER)).toBe(pinnedChat);
    expect(tabForLink('/w/acme/weldchat/room/1', [crm, chat], SERVER)).toBe(chat);
  });

  it('is null when no tab is in it, or the link isn’t a path', () => {
    expect(tabForLink('/weldmail', [crm, chat], SERVER)).toBeNull();
    expect(tabForLink('//evil.example/weldchat', [chat], SERVER)).toBeNull();
    expect(tabForLink('https://evil.example', [chat], SERVER)).toBeNull();
    expect(tabForLink('/', [chat], SERVER)).toBeNull();
  });
});
