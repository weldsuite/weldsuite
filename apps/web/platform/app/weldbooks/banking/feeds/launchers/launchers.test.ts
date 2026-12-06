import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BankFeedLinkSession } from '@/lib/api/domains/weldbooks-bank-feeds';

import { launcherFor } from './index';
import { readPendingLink, clearPendingLink, safeReturnPath, savePendingLink } from './pending-link';
import { launchRedirect } from './redirect';
import type { LaunchContext } from './types';

const navigate = vi.fn();

function context(overrides: Partial<LaunchContext> = {}): LaunchContext {
  return {
    provider: 'ponto',
    mode: 'create',
    redirectUrl: 'https://app.example/weldbooks/banking/feeds/callback',
    returnTo: '/weldbooks/banking',
    navigate,
    ...overrides,
  };
}

function session(overrides: Partial<BankFeedLinkSession> = {}): BankFeedLinkSession {
  return { provider: 'ponto', kind: 'redirect', historyDays: 540, ...overrides };
}

beforeEach(() => {
  navigate.mockReset();
  window.sessionStorage.clear();
});

describe('launcherFor', () => {
  it('picks the launcher by the link session kind', () => {
    expect(launcherFor('redirect')).toBe(launchRedirect);
  });
});

describe('redirect launcher', () => {
  it('remembers the link and sends the browser to the bank', async () => {
    const url = 'https://auth.ponto.example/authorize?client_id=x&state=state-123';
    const result = await launchRedirect(
      session({ provider: 'ponto', kind: 'redirect', url }),
      context({ provider: 'ponto', returnTo: '/weldbooks/banking/ba_1', defaultBankAccountId: 'ba_1' }),
    );

    expect(result).toEqual({ status: 'redirecting' });
    expect(navigate).toHaveBeenCalledWith(url);
    expect(readPendingLink()).toMatchObject({
      provider: 'ponto',
      kind: 'redirect',
      mode: 'create',
      state: 'state-123',
      returnTo: '/weldbooks/banking/ba_1',
      defaultBankAccountId: 'ba_1',
      redirectUrl: 'https://app.example/weldbooks/banking/feeds/callback',
    });
  });

  it('keeps the connection being repaired', async () => {
    await launchRedirect(
      session({ provider: 'enable_banking', kind: 'redirect', url: 'https://eb.example/auth' }),
      context({ provider: 'enable_banking', mode: 'reauth', connectionId: 'bkc_7' }),
    );
    expect(readPendingLink()).toMatchObject({ provider: 'enable_banking', mode: 'reauth', connectionId: 'bkc_7' });
    expect(readPendingLink()?.state).toBeUndefined();
  });

  it('refuses a link that is not https and a session without one', async () => {
    await expect(
      launchRedirect(session({ kind: 'redirect', url: 'http://evil.example/auth' }), context()),
    ).rejects.toMatchObject({ code: 'insecure_url' });
    await expect(launchRedirect(session({ kind: 'redirect' }), context())).rejects.toMatchObject({
      code: 'incomplete_session',
    });
    expect(navigate).not.toHaveBeenCalled();
    expect(readPendingLink()).toBeNull();
  });
});

describe('pending link', () => {
  const link = {
    provider: 'ponto',
    kind: 'redirect' as const,
    mode: 'create' as const,
    redirectUrl: 'https://app.example/cb',
    returnTo: '/weldbooks/banking/feeds',
  };

  it('expires after an hour and can be cleared', () => {
    const start = Date.now();
    savePendingLink(link, start);
    expect(readPendingLink(start + 59 * 60_000)).toMatchObject({ provider: 'ponto' });
    expect(readPendingLink(start + 61 * 60_000)).toBeNull();

    savePendingLink(link, start);
    clearPendingLink();
    expect(readPendingLink(start)).toBeNull();
  });

  it('ignores malformed storage', () => {
    window.sessionStorage.setItem('weldsuite.bankFeeds.pendingLink', '{"provider":1}');
    expect(readPendingLink()).toBeNull();
    window.sessionStorage.setItem('weldsuite.bankFeeds.pendingLink', 'not json');
    expect(readPendingLink()).toBeNull();
  });

  it('only returns to paths inside WeldBooks', () => {
    expect(safeReturnPath('/weldbooks/banking/ba_1')).toBe('/weldbooks/banking/ba_1');
    expect(safeReturnPath('https://evil.example')).toBe('/weldbooks/banking/feeds');
    expect(safeReturnPath('//evil.example/weldbooks/')).toBe('/weldbooks/banking/feeds');
    expect(safeReturnPath(undefined)).toBe('/weldbooks/banking/feeds');
  });
});
