import { describe, expect, it } from 'vitest';
import type { TaskRow } from '@weldsuite/app-api-client/domains/tasks';
import { duplicatedFields } from './task-duplicate-fields';

const task = (fields: Partial<TaskRow>) => ({ id: 'tsk_1', number: 7, title: 'Plan', ...fields }) as TaskRow;

describe('duplicatedFields', () => {
  it('takes the epic, sprint, acceptance criteria and custom fields along', () => {
    const agile = { epicId: 'tsk_epic', sprintId: 'spr_1', acceptanceCriteria: 'It works', customFields: { cost: 3 }, storyPoints: 0 };
    expect(duplicatedFields(task({ status: 'review', ...agile } as Partial<TaskRow>))).toEqual({ status: 'review', ...agile });
  });

  it('leaves out what the task does not have, and its own id and number', () => {
    expect(duplicatedFields(task({ description: '', epicId: null, assigneeIds: [], priority: 'high' } as Partial<TaskRow>))).toEqual({
      status: 'todo',
      priority: 'high',
    });
  });

  it('sends the estimate as text', () => {
    expect(duplicatedFields(task({ estimatedHours: 2.5 } as unknown as Partial<TaskRow>))).toMatchObject({ estimatedHours: '2.5' });
  });
});
