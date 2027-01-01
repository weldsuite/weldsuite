import { useMemo } from 'react';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { usePreviewMode } from '@/contexts/preview-mode-context';
import { useWorkspaceId } from '@/contexts/workspace-context';
import { useAppApi } from '@/lib/api/use-app-api';
import { useI18n } from '@/lib/i18n/provider';
import type { SheetFileLocale } from '@weldsuite/app-api-client/schemas/sheets';
import { driveKeys } from '@/hooks/queries/use-drive-queries';
import { LocalSheetStore, type NewSheet, type SheetDirectory, type SheetMeta } from './sheet-store';
import { ApiSheetDirectory } from './api-sheet-directory';

const localStores = new Map<string, LocalSheetStore>();

/** The signed-out preview keeps its sheets in the browser. */
export function useLocalSheetStore(): LocalSheetStore | null {
  const preview = usePreviewMode();
  return useMemo(() => {
    if (!preview) return null;
    let store = localStores.get('preview');
    if (!store) {
      store = new LocalSheetStore('preview');
      localStores.set('preview', store);
    }
    return store;
  }, [preview]);
}

/** Where the sheet list lives: sheets-api in a workspace, the browser in the preview. */
export function useSheetDirectory(): SheetDirectory | null {
  const local = useLocalSheetStore();
  const workspaceId = useWorkspaceId();
  const appApi = useAppApi();
  return useMemo(() => local ?? (workspaceId ? new ApiSheetDirectory(appApi.sheets) : null), [local, workspaceId, appApi.sheets]);
}

/** Query key prefix the `sheet` entity event invalidates (lib/realtime/sync-map.ts). */
export const sheetsQueryKey = ['weldsheets'] as const;

function useListKey() {
  const workspaceId = useWorkspaceId();
  const preview = usePreviewMode();
  return [...sheetsQueryKey, 'list', preview ? 'preview' : workspaceId] as const;
}

export function useSheetList() {
  const directory = useSheetDirectory();
  const preview = usePreviewMode();
  return useQuery({
    queryKey: useListKey(),
    queryFn: () => directory!.list(),
    enabled: !!directory,
    // The preview's sheets are local data: no point persisting them in the query cache as well.
    meta: preview ? { persist: false } : undefined,
  });
}

/** Every spreadsheet, not only the recent ones: a folder's page and Shared with me pick theirs from it. */
export function useEverySheet() {
  const directory = useSheetDirectory();
  const preview = usePreviewMode();
  return useQuery({
    // Under the list's own key, so what refreshes the list refreshes this.
    queryKey: [...useListKey(), 'every'],
    queryFn: () => directory!.list({ every: true }),
    enabled: !!directory,
    meta: preview ? { persist: false } : undefined,
  });
}

export function useSheetMutations() {
  const { t } = useI18n();
  const directory = useSheetDirectory();
  const { files } = useAppApi();
  const listKey = useListKey();
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: listKey });
  const create = useMutation({
    mutationFn: (sheet: NewSheet) => directory!.create(sheet),
    onSuccess: invalidate,
  });
  const rename = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => directory!.rename(id, name),
    onSuccess: invalidate,
  });
  // A spreadsheet moves as the WeldDrive file it is.
  const move = useMutation({
    mutationFn: ({ fileId, folderId }: { fileId: string; folderId: string | null }) => files.move(fileId, { folderId }),
    onSuccess: () => Promise.all([invalidate(), queryClient.invalidateQueries({ queryKey: driveKeys.all })]),
    onError: () => toast.error(t.welddrive.toasts.failedToMoveFileMutation),
  });
  const remove = useMutation({
    mutationFn: (id: string) => directory!.remove(id),
    onSuccess: invalidate,
  });
  const importFile = useMutation({
    mutationFn: ({ file, locale }: { file: File; locale: SheetFileLocale }) => directory!.importFile(file, locale),
    onSuccess: invalidate,
  });
  return { create, rename, move, remove, importFile };
}

export type { SheetMeta };
