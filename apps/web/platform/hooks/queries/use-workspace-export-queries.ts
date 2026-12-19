/**
 * Workspace data export (Settings > Data export): the owner's list of exports,
 * starting one, getting a download link and deleting one.
 *
 * The endpoints live in the Rust backend (`/api/workspace-exports`) and answer
 * owners only. Creating an export and asking for a download link are sensitive
 * actions; the shared client handles the step-up (re-sign-in) answer.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAppApi } from '@/lib/api/use-app-api';
import { useIdleAwareRefetchInterval } from '@/hooks/use-user-idle';
import {
  isWorkspaceExportActive,
  type WorkspaceExport,
} from '@weldsuite/app-api-client/schemas/workspace-exports';

export const workspaceExportKeys = {
  all: ['workspace-exports'] as const,
  list: () => [...workspaceExportKeys.all, 'list'] as const,
};

/** How often the list is read again while an export is being built. */
export const WORKSPACE_EXPORT_POLL_MS = 10_000;

/**
 * The workspace's exports, newest first. Polls while one is pending or
 * running (and the person is there), otherwise it does not poll.
 */
export function useWorkspaceExports(enabled = true) {
  const { workspaceExports } = useAppApi();
  const queryClient = useQueryClient();
  const key = workspaceExportKeys.list();
  const cached = queryClient.getQueryData<WorkspaceExport[]>(key);
  const building = (cached ?? []).some((item) => isWorkspaceExportActive(item.status));
  const refetchInterval = useIdleAwareRefetchInterval(key, WORKSPACE_EXPORT_POLL_MS, { active: building });

  return useQuery({
    queryKey: key,
    queryFn: async () => (await workspaceExports.list()).data,
    enabled,
    refetchInterval: building ? refetchInterval : false,
  });
}

/** Start an export. 409 `CONFLICT` when one is already pending or running. */
export function useCreateWorkspaceExport() {
  const { workspaceExports } = useAppApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => (await workspaceExports.create()).data,
    // A 409 means the list on screen was behind: read it again either way.
    onSettled: () => queryClient.invalidateQueries({ queryKey: workspaceExportKeys.all }),
  });
}

/** A short-lived link to stream the ZIP; the page navigates the browser to it. */
export function useWorkspaceExportDownloadLink() {
  const { workspaceExports } = useAppApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => (await workspaceExports.download(id)).data,
    // 409 (not ready) and 410 (expired) mean the status moved on.
    onError: () => queryClient.invalidateQueries({ queryKey: workspaceExportKeys.all }),
  });
}

export function useDeleteWorkspaceExport() {
  const { workspaceExports } = useAppApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => workspaceExports.remove(id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: workspaceExportKeys.all }),
  });
}
