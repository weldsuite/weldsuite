import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { usePreviewMode } from '@/contexts/preview-mode-context';
import { useWorkspaceId } from '@/contexts/workspace-context';
import { driveKeys } from '@/hooks/queries/use-drive-queries';
import { useAppApi } from '@/lib/api/use-app-api';
import { useI18n } from '@/lib/i18n/provider';
import { ApiBoardDirectory } from './api-board-directory';
import { LocalBoardStore, type BoardCreateOptions, type BoardDirectory, type BoardListOptions, type BoardMeta } from './board-store';

const localStores = new Map<string, LocalBoardStore>();

/** The signed-out preview keeps its boards in the browser. */
export function useLocalBoardStore(): LocalBoardStore | null {
  const preview = usePreviewMode();
  return useMemo(() => {
    if (!preview) return null;
    let store = localStores.get('preview');
    if (!store) {
      store = new LocalBoardStore('preview');
      localStores.set('preview', store);
    }
    return store;
  }, [preview]);
}

export function useBoardDirectory(): BoardDirectory | null {
  const local = useLocalBoardStore();
  const workspaceId = useWorkspaceId();
  const appApi = useAppApi();
  return useMemo(() => local ?? (workspaceId ? new ApiBoardDirectory(appApi.boards) : null), [local, workspaceId, appApi.boards]);
}

/** Query key prefix the `board` entity event invalidates (lib/realtime/sync-map.ts). */
export const boardsQueryKey = ['weldboard'] as const;

function useListKey(options: BoardListOptions) {
  const workspaceId = useWorkspaceId();
  const preview = usePreviewMode();
  return [...boardsQueryKey, 'list', preview ? 'preview' : workspaceId, options.projectId ?? null, !!options.templates, !!options.projects, !!options.every] as const;
}

export function useBoardList(options: BoardListOptions = {}, enabled = true) {
  const directory = useBoardDirectory();
  const preview = usePreviewMode();
  const local = preview && (options.projectId || options.templates || options.projects);
  return useQuery({
    queryKey: useListKey(options),
    queryFn: () => (local ? Promise.resolve([] as BoardMeta[]) : directory!.list(options)),
    enabled: !!directory && enabled,
    meta: preview ? { persist: false } : undefined,
  });
}

/** Every board that is in no project, not only the recent ones: a folder's page and Shared with me pick theirs from it. */
export function useEveryBoard() {
  return useBoardList({ every: true });
}

export function useBoardMutations() {
  const directory = useBoardDirectory();
  const queryClient = useQueryClient();
  const { t } = useI18n();
  const th = t.weldboard.home;
  const invalidate = () => queryClient.invalidateQueries({ queryKey: boardsQueryKey });
  // Each failure says so here; callers that await `mutateAsync` only need to stop.
  const create = useMutation({
    mutationFn: ({ name, ...options }: { name: string } & BoardCreateOptions) => directory!.create(name, options),
    onSuccess: invalidate,
    onError: () => toast.error(th.createFailed),
  });
  const rename = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => directory!.rename(id, name),
    onSuccess: invalidate,
    onError: () => toast.error(th.renameFailed),
  });
  const move = useMutation({
    mutationFn: ({ id, folderId }: { id: string; folderId: string | null }) => directory!.move(id, folderId),
    onSuccess: () => Promise.all([invalidate(), queryClient.invalidateQueries({ queryKey: driveKeys.all })]),
    onError: () => toast.error(t.welddrive.toasts.failedToMoveFileMutation),
  });
  const remove = useMutation({
    mutationFn: (id: string) => directory!.remove(id),
    onSuccess: invalidate,
    onError: () => toast.error(th.deleteFailed),
  });
  return { create, rename, move, remove };
}

export type { BoardMeta };
