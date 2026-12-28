import type { TaskRow } from '@weldsuite/app-api-client/domains/tasks';

type WithoutEmpty<T> = { [K in keyof T]?: NonNullable<T[K]> };

/** The entries that hold something: no null, no empty text and no empty list. */
function withoutEmpty<T extends Record<string, unknown>>(fields: T): WithoutEmpty<T> {
  const filled = Object.entries(fields).filter(([, value]) => value != null && value !== '' && !(Array.isArray(value) && value.length === 0));
  return Object.fromEntries(filled) as WithoutEmpty<T>;
}

/** The fields that a copy of a task takes over. Empty ones are left out, so the API applies its defaults. */
export function duplicatedFields(task: TaskRow) {
  return {
    status: task.status ?? 'todo',
    ...withoutEmpty({
      description: task.description,
      priority: task.priority,
      type: task.type,
      projectId: task.projectId,
      stageId: task.stageId,
      parentTaskId: task.parentTaskId,
      assigneeId: task.assigneeId,
      assigneeIds: task.assigneeIds,
      dueDate: task.dueDate,
      startDate: task.startDate,
      duration: task.duration,
      storyPoints: task.storyPoints,
      estimatedHours: task.estimatedHours == null ? null : String(task.estimatedHours),
      labels: task.labels,
      tags: task.tags,
      repeat: task.repeat,
      epicId: task.epicId,
      sprintId: task.sprintId,
      acceptanceCriteria: task.acceptanceCriteria,
      customFields: task.customFields,
    }),
  };
}
