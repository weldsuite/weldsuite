import { describe, expect, it } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { keyMentions, refreshAfterDelete } from './refresh-after-delete';

describe('keyMentions', () => {
  it('finds the id as a key part or a filter value', () => {
    expect(keyMentions(['deals', 'detail', 'opp_1'], 'opp_1')).toBe(true);
    expect(keyMentions(['deals', 'list', { pipelineId: 'opp_1' }], 'opp_1')).toBe(true);
    expect(keyMentions(['deals', 'list', { pipelineId: 'pip_2' }], 'opp_1')).toBe(false);
    expect(keyMentions(['deals', 'detail', 'opp_10'], 'opp_1')).toBe(false);
  });
});

describe('refreshAfterDelete', () => {
  it('refetches the lists but not the deleted record', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const calls: string[] = [];
    const fetcher = (name: string) => async () => {
      calls.push(name);
      return name;
    };
    const list = new QueryObserver(qc, { queryKey: ['deals', 'list'], queryFn: fetcher('list') });
    const detail = new QueryObserver(qc, { queryKey: ['deals', 'detail', 'opp_1'], queryFn: fetcher('detail') });
    const unsubscribeList = list.subscribe(() => {});
    const unsubscribeDetail = detail.subscribe(() => {});
    await qc.fetchQuery({ queryKey: ['deals', 'detail', 'opp_2'], queryFn: fetcher('other') });
    await qc.fetchQuery({ queryKey: ['deals', 'activity', 'opp_1'], queryFn: fetcher('activity') });
    await new Promise((resolve) => setTimeout(resolve, 0));
    calls.length = 0;

    refreshAfterDelete(qc, 'opp_1', [['deals']]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(calls).toEqual(['list']);
    // The unused query that names the deleted id is dropped; the mounted one stays until it unmounts.
    expect(qc.getQueryCache().find({ queryKey: ['deals', 'activity', 'opp_1'] })).toBeUndefined();
    expect(qc.getQueryCache().find({ queryKey: ['deals', 'detail', 'opp_1'] })).toBeDefined();
    // Other records are only marked stale, not dropped.
    expect(qc.getQueryCache().find({ queryKey: ['deals', 'detail', 'opp_2'] })?.isStale()).toBe(true);
    unsubscribeList();
    unsubscribeDetail();
  });
});
