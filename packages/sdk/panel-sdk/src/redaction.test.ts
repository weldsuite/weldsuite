/**
 * `redactPage` and `recording: false`: what an app with private pages (record
 * names in titles, ids and tokens in addresses) can keep from ever leaving the
 * browser, whatever the project's settings say.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PageDescription } from './client';
import type { PanelRecorder, RecorderFactory } from './recorder-api';
import { stateKey } from './storage';
import { defineOn, onCleanup, resetPage, setup, TOKEN } from './test/harness';
import type { ClientConfig, WireEvent, WirePeopleOp } from './wire';

afterEach(resetPage);

const byName = (events: WireEvent[], name: string) => events.filter((e) => e.name === name);

/** Like an app's route templates: `/companies/cmp_1?q=acme` is `/companies/:id`; another site keeps only its origin. */
function templates({ url }: PageDescription): PageDescription {
  const u = new URL(url);
  if (u.origin !== location.origin) return { url: `${u.origin}/`, title: '' };
  const path = u.pathname.replace(/\/cmp_[^/]+/g, '/:id');
  return { url: `${u.origin}${path}`, title: path };
}

function referrer(value: string): void {
  Object.defineProperty(document, 'referrer', { value, configurable: true });
  onCleanup(() => Object.defineProperty(document, 'referrer', { value: '', configurable: true }));
}

describe('redactPage', () => {
  it('rewrites the address and title of every event, and leaves the real ones out', async () => {
    history.replaceState(null, '', '/companies/cmp_1?q=acme#notes');
    document.title = 'Acme Industries · Companies';
    onCleanup(() => {
      document.title = '';
    });
    const { client, net } = setup({ consentMode: 'none' }, { redactPage: templates });
    client.api.track('Opened');
    history.pushState(null, '', '/companies/cmp_2');
    await client.api.flush();

    const events = await net.events();
    expect(events.map((e) => `${e.name} ${e.url} ${e.title}`)).toEqual([
      '$pageview https://shop.example.com/companies/:id /companies/:id',
      'Opened https://shop.example.com/companies/:id /companies/:id',
      '$pageleave https://shop.example.com/companies/:id /companies/:id',
      '$pageview https://shop.example.com/companies/:id /companies/:id',
    ]);
    expect(JSON.stringify(events)).not.toMatch(/cmp_|acme|Acme/);
  });

  it('rewrites the referrer and the first touch, keeping the UTM tags', async () => {
    history.replaceState(null, '', '/companies/cmp_1?utm_source=news');
    referrer('https://mail.example.net/inbox/42?token=secret');
    const { client, net } = setup({ consentMode: 'none' }, { redactPage: templates });
    await client.api.flush();

    const [pageview] = byName(await net.events(), '$pageview');
    expect(pageview.referrer).toBe('https://mail.example.net/');
    expect(pageview.props).toEqual({
      $initial_referrer: 'https://mail.example.net/',
      $initial_referring_domain: 'mail.example.net',
      $initial_landing_path: '/companies/:id',
      $initial_utm_source: 'news',
    });
  });

  it('keeps a direct visit direct, on events and on the profile', async () => {
    history.replaceState(null, '', '/companies/cmp_1');
    const { client, net } = setup({ consentMode: 'none' }, { redactPage: templates });
    client.api.identify('usr_1');
    await client.api.flush();

    const direct = { $initial_referrer: '$direct', $initial_referring_domain: '$direct', $initial_landing_path: '/companies/:id' };
    const [pageview] = byName(await net.events(), '$pageview');
    expect(pageview.referrer).toBeUndefined();
    expect(pageview.props).toEqual(direct);
    const people = ([] as WirePeopleOp[]).concat(...(await net.sent()).map((s) => s.batch.people || []));
    expect(people.find((op) => op.op === 'set_once')).toMatchObject({ props: direct });
  });

  it('reports the rewritten path of the page a quick back left', async () => {
    vi.useFakeTimers();
    const { client, net } = setup({ consentMode: 'none' }, { redactPage: templates });
    history.pushState(null, '', '/companies/cmp_9');
    await vi.advanceTimersByTimeAsync(2000);
    history.pushState(null, '', '/');
    await client.api.flush();

    const [back] = byName(await net.events(), '$quickback');
    expect(back.props).toMatchObject({ $from: '/companies/:id' });
  });

  it('leaves exclusions to the real path', async () => {
    history.replaceState(null, '', '/admin/cmp_1');
    const { client, net } = setup({ consentMode: 'none', excludedUrls: ['/admin/*'] }, { redactPage: templates });
    client.api.track('Hidden');
    history.pushState(null, '', '/companies/cmp_1');
    await client.api.flush();
    expect((await net.events()).map((e) => e.name)).toEqual(['$pageview']);
  });

  it('rewrites the first touch on the profile too', async () => {
    history.replaceState(null, '', '/companies/cmp_1');
    referrer('https://mail.example.net/inbox/42');
    const { client, net } = setup({ consentMode: 'none' }, { redactPage: templates });
    client.api.identify('usr_1');
    await client.api.flush();

    const people = ([] as WirePeopleOp[]).concat(...(await net.sent()).map((s) => s.batch.people || []));
    expect(people.find((op) => op.op === 'set_once')).toMatchObject({
      props: { $initial_referrer: 'https://mail.example.net/', $initial_landing_path: '/companies/:id' },
    });
    expect(JSON.stringify(people)).not.toMatch(/cmp_|inbox/);
  });

  it("rewrites an inline script's error source, which is the page, and keeps a script's", async () => {
    history.replaceState(null, '', '/companies/cmp_1?tab=notes');
    const { client, net } = setup({ consentMode: 'none' }, { redactPage: templates });
    window.dispatchEvent(new ErrorEvent('error', { message: 'inline', filename: location.href, lineno: 1, colno: 1 }));
    window.dispatchEvent(new ErrorEvent('error', { message: 'bundle', filename: `${location.origin}/assets/app.js`, lineno: 1, colno: 1 }));
    await client.api.flush();

    const sources = byName(await net.events(), '$exception').map((e) => e.props && e.props.$source);
    expect(sources).toEqual(['https://shop.example.com/companies/:id', 'https://shop.example.com/assets/app.js']);
  });

  it('sends the origin and no title when the rewrite fails', async () => {
    history.replaceState(null, '', '/companies/cmp_1');
    document.title = 'Acme Industries';
    onCleanup(() => {
      document.title = '';
    });
    const redactPage = vi.fn((): PageDescription => {
      throw new Error('no route');
    });
    const { client, net } = setup({ consentMode: 'none' }, { redactPage });
    await client.api.flush();

    const [pageview] = await net.events();
    expect(pageview.url).toBe('https://shop.example.com/');
    expect(pageview.title).toBeUndefined();
  });
});

describe('recording: false', () => {
  const RECORDING: Partial<ClientConfig> = {
    consentMode: 'none',
    recordingSampleRate: 1,
    recordingBlocked: false,
    snapshot: { pageGroupId: 'pnh_all', urlPattern: '/*', deviceClass: 'desktop' },
  };

  it('never loads the recorder or sends a heatmap snapshot, whatever the project says', async () => {
    vi.useFakeTimers();
    defineOn(window, 'innerWidth', 1280);
    const recorder = { start: vi.fn<PanelRecorder['start']>(), stop: vi.fn<PanelRecorder['stop']>(), snapshot: vi.fn<PanelRecorder['snapshot']>() };
    const factory = vi.fn<RecorderFactory>(() => recorder);
    const { client } = setup(RECORDING, { recorder: factory, recording: false });
    client.api.track('Browsing');
    history.pushState(null, '', '/next');
    await vi.advanceTimersByTimeAsync(5000);

    expect(factory).not.toHaveBeenCalled();
    expect(document.querySelector('script[src$="/rec.js"]')).toBeNull();
    // Still counted, with ids: only recording is off.
    expect(localStorage.getItem(stateKey(TOKEN))).not.toBeNull();
  });
});
