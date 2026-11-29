import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryClient } from '@/lib/query-client';
import { projectStageKeys } from '@/hooks/queries/project-stage-keys';
import { setProjectsApiTokenProvider, stagesApi } from './api-client';

const ok = () =>
  new Response(JSON.stringify({ data: { success: true } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

describe('stagesApi', () => {
  beforeEach(() => {
    setProjectsApiTokenProvider(async () => 'token');
    vi.stubGlobal('fetch', vi.fn(async () => ok()));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('refreshes the cached stage lists after every change', async () => {
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    await stagesApi.create('p1', { name: 'QA' });
    await stagesApi.update('p1', 's1', { name: 'Testing' });
    await stagesApi.delete('p1', 's1', 's2');
    await stagesApi.reorder('p1', ['s2', 's3']);
    expect(invalidate).toHaveBeenCalledTimes(4);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: projectStageKeys.all });
  });

  it('refreshes them after a failed change too', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })));
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const result = await stagesApi.update('p1', 's1', { name: 'Testing' });
    expect(result.success).toBe(false);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: projectStageKeys.all });
  });

  it('does not refresh them for a read', async () => {
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    await stagesApi.list('p1');
    expect(invalidate).not.toHaveBeenCalled();
  });
});
