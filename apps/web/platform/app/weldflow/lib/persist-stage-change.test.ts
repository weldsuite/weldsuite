import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./api-client', () => ({ tasksApi: { toggle: vi.fn(), update: vi.fn() } }));

import { tasksApi } from './api-client';
import { persistStageChange } from './persist-stage-change';

describe('persistStageChange', () => {
  beforeEach(() => {
    vi.mocked(tasksApi.toggle).mockResolvedValue({ success: true, data: { nextTaskId: 'task_2' } } as never);
  });

  it.each([['todo', 'done'], ['done', 'todo']])('fails when the stage is not saved (%s to %s)', async (from, to) => {
    vi.mocked(tasksApi.update).mockResolvedValue({ success: false, error: 'No' } as never);
    expect(await persistStageChange('prj_1', 'task_1', 'stage_2', from, to)).toMatchObject({ success: false, error: 'No' });
  });

  it('answers the next task of a finished recurring one', async () => {
    vi.mocked(tasksApi.update).mockResolvedValue({ success: true } as never);
    expect(await persistStageChange('prj_1', 'task_1', 'stage_2', 'todo', 'done')).toMatchObject({ success: true, data: { nextTaskId: 'task_2' } });
  });
});
