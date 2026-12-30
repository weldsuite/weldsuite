import { describe, expect, it } from 'vitest';
import { classifyWindowOpen, isAppPage, isExternalUrl, linkFromPage, linkInPage, mailLinkPage, tabForLink } from './links';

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

  it('opens other websites as web tabs, unless the page sizes a window for one', () => {
    const url = 'https://example.com/';
    expect(open(url)).toEqual({ kind: 'web', url, background: false });
    expect(open(url, 'background-tab')).toEqual({ kind: 'web', url, background: true });
    expect(open(url, 'new-window')).toEqual({ kind: 'web', url, background: false });
    expect(open(url, 'new-window', 'popup,width=500')).toEqual({ kind: 'external', url });
  });

  it('sends the backend’s paths to the browser, and mail to the mail app', () => {
    for (const url of [`${SERVER}/api/files/1`, `${SERVER}/public/x`, `${SERVER}/v1`, 'mailto:a@example.com']) {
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

describe('mailLinkPage', () => {
  it('knows WeldMail’s link check, and the email the link was in', () => {
    const hash = '#m=msg_1&u=https%3A%2F%2Fexample.com%2F&t=x';
    expect(mailLinkPage(`${SERVER}/w/acme/weldmail/link${hash}`, SERVER)).toEqual({ messageId: 'msg_1' });
    expect(mailLinkPage(`${SERVER}/weldmail/link`, SERVER)).toEqual({ messageId: null });
    expect(mailLinkPage(`${SERVER}/weldmail/links${hash}`, SERVER)).toBeNull();
    expect(mailLinkPage(`https://evil.example/weldmail/link${hash}`, SERVER)).toBeNull();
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

  it('never picks a tab of another workspace', () => {
    const other = { url: `${SERVER}/w/other/weldchat`, pinned: true };
    expect(tabForLink('/w/acme/weldchat/room/1', [other, chat], SERVER)).toBe(chat);
    expect(tabForLink('/w/acme/weldchat/room/1', [other], SERVER)).toBeNull();
  });

  it('is null when no tab is in it, or the link isn’t a path', () => {
    expect(tabForLink('/weldmail', [crm, chat], SERVER)).toBeNull();
    expect(tabForLink('//evil.example/weldchat', [chat], SERVER)).toBeNull();
    expect(tabForLink('https://evil.example', [chat], SERVER)).toBeNull();
    expect(tabForLink('/', [chat], SERVER)).toBeNull();
  });
});

describe('linkFromPage and linkInPage', () => {
  it('name the workspace of the page a link came from, and take it off again', () => {
    const link = linkFromPage('/weldchat/room/1?m=2', `${SERVER}/w/acme/weldcrm`);
    expect(link).toBe('/w/acme/weldchat/room/1?m=2');
    expect(linkInPage(link)).toBe('/weldchat/room/1?m=2');
  });

  it('leave a link alone that has one, or that is no path of the app', () => {
    expect(linkFromPage('/w/other/weldchat', `${SERVER}/w/acme/weldcrm`)).toBe('/w/other/weldchat');
    expect(linkFromPage('https://example.com', `${SERVER}/w/acme/weldcrm`)).toBe('https://example.com');
    expect(linkFromPage('/weldchat', `${SERVER}/weldcrm`)).toBe('/weldchat');
    expect(linkFromPage('/weldchat', undefined)).toBe('/weldchat');
  });
});
