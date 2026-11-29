import { describe, expect, it } from 'vitest';
import { stageOfTask, type ProjectStage } from './use-project-stages-queries';

const stages: ProjectStage[] = [
  { id: 'a', name: 'To Do', color: '#000', systemStatus: 'todo' },
  { id: 'b', name: 'Doing', color: '#000', systemStatus: 'in_progress' },
  { id: 'c', name: 'Blocked', color: '#000', systemStatus: 'in_progress' },
  { id: 'd', name: 'In Review', color: '#000', systemStatus: 'review' },
];

describe('stageOfTask', () => {
  it('uses the task stage when it belongs to the project', () => {
    expect(stageOfTask(stages, { stageId: 'c', status: 'in_progress' })?.id).toBe('c');
  });

  it('falls back to the first stage counting as the status', () => {
    expect(stageOfTask(stages, { stageId: null, status: 'in_progress' })?.id).toBe('b');
    expect(stageOfTask(stages, { status: 'in_review' })?.id).toBe('d');
  });

  it('finds nothing for a status the project does not have', () => {
    expect(stageOfTask(stages, { status: 'testing' })).toBeUndefined();
  });
});
