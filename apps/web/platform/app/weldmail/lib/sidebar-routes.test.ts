import { describe, expect, it } from 'vitest';
import { mailAnalyticsGroup, resolveMailAccountId } from './sidebar-routes';

const ACCOUNTS = [
  { id: 'acc_other', isDefault: false },
  { id: 'acc_default', isDefault: true },
];

describe('resolveMailAccountId', () => {
  it('scopes the sidebar to the mailbox in the path', () => {
    expect(resolveMailAccountId('/weldmail/acc_1/inbox', false, ACCOUNTS)).toBe('acc_1');
  });

  it('never reads a page of its own as a mailbox id', () => {
    for (const page of ['analytics', 'subscriptions', 'scheduled', 'search', 'setup']) {
      expect(resolveMailAccountId(`/weldmail/${page}`, false, ACCOUNTS)).toBe('acc_default');
    }
  });

  it('falls back to the default mailbox in unified mode, else the first one', () => {
    expect(resolveMailAccountId('/weldmail/unified/inbox', true, ACCOUNTS)).toBe('acc_default');
    expect(resolveMailAccountId('/weldmail', false, [{ id: 'acc_only', isDefault: false }])).toBe('acc_only');
  });

  it('has no mailbox without accounts', () => {
    expect(resolveMailAccountId('/weldmail/analytics', false, [])).toBeUndefined();
    expect(resolveMailAccountId(null, false, [])).toBeUndefined();
  });
});

describe('mailAnalyticsGroup', () => {
  it('links the Analytics overview for those who may read its numbers', () => {
    const [item] = mailAnalyticsGroup('Analytics').items;
    expect(item?.title).toBe('Analytics');
    expect(item?.href).toBe('/weldmail/analytics');
    expect(item?.permission).toBe('weldmail:analytics:read');
  });
});
