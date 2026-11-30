import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { externalWebhookKeys } from './use-external-webhook-queries';

describe('externalWebhookKeys.lists', () => {
  it('matches a list whose key was restored from the persisted cache (undefined became null)', () => {
    const qc = new QueryClient();
    // JSON storage turns the `undefined` filters of the live key into `null`.
    qc.setQueryData(['external-webhooks', 'list', null], { data: [] });
    qc.setQueryData(externalWebhookKeys.list({ status: 'active' }), { data: [] });

    void qc.invalidateQueries({ queryKey: externalWebhookKeys.lists(), refetchType: 'none' });

    const states = qc
      .getQueryCache()
      .findAll({ queryKey: externalWebhookKeys.lists() })
      .map((q) => q.state.isInvalidated);
    expect(states).toEqual([true, true]);
  });

  it('does not touch other webhook queries', () => {
    const qc = new QueryClient();
    qc.setQueryData(externalWebhookKeys.events(), { data: [] });
    void qc.invalidateQueries({ queryKey: externalWebhookKeys.lists(), refetchType: 'none' });
    expect(qc.getQueryState(externalWebhookKeys.events())?.isInvalidated).toBe(false);
  });
});
