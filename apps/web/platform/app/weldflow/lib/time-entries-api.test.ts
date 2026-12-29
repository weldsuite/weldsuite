import { afterEach, describe, expect, it, vi } from 'vitest';
import { setProjectsApiTokenProvider, timeEntriesApi } from './api-client';

describe('timeEntriesApi.update', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ['moves an entry to another task', { taskId: 'task_2' }],
    ['clears the task, description and times', { taskId: null, description: null, startTime: null, endTime: null }],
  ])('%s', async (_what, change) => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ data: { id: 'te_1' } }));
    vi.stubGlobal('fetch', fetchMock);
    setProjectsApiTokenProvider(async () => 'token');

    await timeEntriesApi.update('prj_1', 'te_1', change);

    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1].body))).toEqual(change);
  });
});
