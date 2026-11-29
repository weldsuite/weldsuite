import { useQuery } from '@tanstack/react-query';
import { normalizeTaskStatus } from '@weldsuite/app-api-client/schemas/tasks';
import { stagesApi } from '@/app/weldflow/lib/api-client';

export interface ProjectStage {
  id: string;
  name: string;
  color: string;
  /** The built-in status the stage counts as (`todo`, `in_progress`, `done`, ...). */
  systemStatus: string;
}

export const projectStageKeys = {
  all: ['project-pipeline-stages'] as const,
  list: (projectId: string) => [...projectStageKeys.all, projectId] as const,
};

/**
 * A project's pipeline stages in board order: the statuses the project offers.
 * Disabled without a project; a task outside any project has only the built-in
 * statuses.
 */
export function useProjectStages(projectId: string | null | undefined) {
  return useQuery({
    queryKey: projectStageKeys.list(projectId ?? ''),
    enabled: !!projectId,
    staleTime: 10_000,
    queryFn: async (): Promise<ProjectStage[]> => {
      const result = await stagesApi.list(projectId as string);
      if (!result.success) throw new Error(result.error || 'Failed to load stages');
      const rows = Array.isArray(result.data) ? result.data : [];
      return [...rows]
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
        .map((s) => ({
          id: s.id,
          name: s.name,
          color: s.color || '#94a3b8',
          systemStatus: normalizeTaskStatus(s.systemStatus || s.id),
        }));
    },
  });
}

/**
 * The stage a task sits in: its own `stageId`, else the first stage that counts
 * as its status (the same resolution the list and the board use).
 */
export function stageOfTask(
  stages: readonly ProjectStage[],
  task: { stageId?: string | null; status: string },
): ProjectStage | undefined {
  const byId = task.stageId ? stages.find((s) => s.id === task.stageId) : undefined;
  if (byId) return byId;
  const status = normalizeTaskStatus(task.status);
  return stages.find((s) => s.systemStatus === status);
}
