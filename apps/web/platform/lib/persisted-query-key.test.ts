import { describe, expect, it } from 'vitest';
import { QueryClient, dehydrate, hydrate } from '@tanstack/react-query';
import { queryKeySurvivesPersistence } from './persisted-query-key';

describe('queryKeySurvivesPersistence', () => {
  it('accepts keys without undefined', () => {
    expect(queryKeySurvivesPersistence(['external-webhooks', 'list'])).toBe(true);
    expect(queryKeySurvivesPersistence(['tasks', { status: 'open', page: 2 }, null])).toBe(true);
  });

  it('rejects undefined in an array, at any depth', () => {
    expect(queryKeySurvivesPersistence(['external-webhooks', 'list', undefined])).toBe(false);
    expect(queryKeySurvivesPersistence(['tasks', { ids: ['a', undefined] }])).toBe(false);
  });

  it('accepts an undefined object property, which JSON drops and partial matching ignores', () => {
    expect(queryKeySurvivesPersistence(['tasks', { status: undefined, page: 1 }])).toBe(true);
  });

  it('explains the rule: a JSON round trip makes an undefined array item stop matching', async () => {
    const before = new QueryClient();
    before.setQueryData(['external-webhooks', 'list', undefined], [{ id: 'ewh_1' }]);
    const restored = new QueryClient();
    hydrate(restored, JSON.parse(JSON.stringify(dehydrate(before))));

    const matched = restored.getQueryCache().findAll({ queryKey: ['external-webhooks', 'list', undefined] });
    expect(matched).toHaveLength(0);
    expect(restored.getQueryCache().findAll({ queryKey: ['external-webhooks', 'list'] })).toHaveLength(1);
  });
});
