import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { usePreviewMode } from '@/contexts/preview-mode-context';
import { useWorkspaceId } from '@/contexts/workspace-context';
import { driveKeys } from '@/hooks/queries/use-drive-queries';
import { useAppApi } from '@/lib/api/use-app-api';
import { useI18n } from '@/lib/i18n/provider';
import type { DocxImportWarning } from '@weldsuite/docs-engine';
import { readImport, type StoreImage } from '../files';
import { postImportedComments, withoutCommentThreads } from '../comment-texts';
import { ApiDocDirectory } from './api-doc-directory';
import { LocalDocStore, type DocDirectory, type DocMeta, type NewDoc } from './doc-store';

const localStores = new Map<string, LocalDocStore>();

/** The signed-out preview keeps its documents in the browser. */
export function useLocalDocStore(): LocalDocStore | null {
  const preview = usePreviewMode();
  return useMemo(() => {
    if (!preview) return null;
    let store = localStores.get('preview');
    if (!store) {
      store = new LocalDocStore('preview');
      localStores.set('preview', store);
    }
    return store;
  }, [preview]);
}

/** Where the document list lives: docs-api in a workspace, the browser in the preview. */
export function useDocDirectory(): DocDirectory | null {
  const local = useLocalDocStore();
  const workspaceId = useWorkspaceId();
  const appApi = useAppApi();
  return useMemo(() => local ?? (workspaceId ? new ApiDocDirectory(appApi.docs) : null), [local, workspaceId, appApi.docs]);
}

/** Query key prefix the `doc` entity event invalidates (lib/realtime/sync-map.ts). */
export const docsQueryKey = ['welddocs'] as const;

function useListKey() {
  const workspaceId = useWorkspaceId();
  const preview = usePreviewMode();
  return [...docsQueryKey, 'list', preview ? 'preview' : workspaceId] as const;
}

export function useDocList() {
  const directory = useDocDirectory();
  const preview = usePreviewMode();
  return useQuery({
    queryKey: useListKey(),
    queryFn: () => directory!.list(),
    enabled: !!directory,
    // The preview's documents are local data: no point persisting them in the query cache as well.
    meta: preview ? { persist: false } : undefined,
  });
}

/** Every document, not only the recent ones: a folder's page and Shared with me pick theirs from it. */
export function useEveryDoc() {
  const directory = useDocDirectory();
  const preview = usePreviewMode();
  return useQuery({
    // Under the list's own key, so what refreshes the list refreshes this.
    queryKey: [...useListKey(), 'every'],
    queryFn: () => directory!.list({ every: true }),
    enabled: !!directory,
    meta: preview ? { persist: false } : undefined,
  });
}

export function useDocMutations() {
  const { t } = useI18n();
  const directory = useDocDirectory();
  const listKey = useListKey();
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: listKey });
  const create = useMutation({
    mutationFn: (doc: NewDoc) => directory!.create(doc),
    onSuccess: invalidate,
  });
  const rename = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => directory!.rename(id, name),
    onSuccess: invalidate,
  });
  const move = useMutation({
    mutationFn: ({ id, folderId }: { id: string; folderId: string | null }) => directory!.move(id, folderId),
    onSuccess: () => Promise.all([invalidate(), queryClient.invalidateQueries({ queryKey: driveKeys.all })]),
    onError: () => toast.error(t.welddrive.toasts.failedToMoveFileMutation),
  });
  const remove = useMutation({
    mutationFn: (id: string) => directory!.remove(id),
    onSuccess: invalidate,
  });
  // Read in the browser (a .docx's pictures stored first), then made like any new document.
  const importFile = useMutation({
    mutationFn: async ({ fileName, bytes, storeImage }: { fileName: string; bytes: Uint8Array; storeImage?: StoreImage }): Promise<{ meta: DocMeta; warnings: DocxImportWarning[] }> => {
      const read = await readImport(fileName, bytes, storeImage);
      // A comment's text goes to the document's chat; a document kept in the browser has none.
      const chat = directory instanceof ApiDocDirectory;
      const meta = await directory!.create({ name: read.name, snapshot: chat ? read.snapshot : withoutCommentThreads(read.snapshot) });
      const warnings = new Set(read.warnings);
      if (read.comments.length && !chat) warnings.add('comments');
      if (read.comments.length && chat) await postImportedComments(meta.id, read.snapshot, read.comments).catch(() => warnings.add('comments'));
      return { meta, warnings: [...warnings].sort() };
    },
    onSuccess: invalidate,
  });
  return { create, rename, move, remove, importFile };
}

export type { DocMeta };
