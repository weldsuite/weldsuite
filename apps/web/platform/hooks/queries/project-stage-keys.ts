/**
 * Query keys of a project's pipeline stages (`useProjectStages`). Kept apart
 * from the hook so the stages API client can refresh them without importing
 * the hook that imports it.
 */
export const projectStageKeys = {
  all: ['project-pipeline-stages'] as const,
  list: (projectId: string) => [...projectStageKeys.all, projectId] as const,
};
