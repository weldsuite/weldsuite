import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PptxImportWarning, PresentationSnapshot } from '@weldsuite/slides-engine';
import { usePreviewMode } from '@/contexts/preview-mode-context';
import { useWorkspaceId } from '@/contexts/workspace-context';
import { slidesQueryKey } from '@/hooks/queries/use-presentation-queries';
import { useAppApi } from '@/lib/api/use-app-api';
import { readImport, type StoreMedia } from '../files';
import { ApiSlideDirectory } from './api-slide-directory';
import { LocalSlideStore, type DeckDirectory, type DeckMeta, type NewDeckInput } from './slide-store';

const localStores = new Map<string, LocalSlideStore>();

/** The signed-out preview keeps its decks in the browser. */
export function useLocalSlideStore(): LocalSlideStore | null {
  const preview = usePreviewMode();
  return useMemo(() => {
    if (!preview) return null;
    let store = localStores.get('preview');
    if (!store) {
      store = new LocalSlideStore('preview');
      localStores.set('preview', store);
    }
    return store;
  }, [preview]);
}

/** Where the deck list lives: the slides module in a workspace, the browser in the preview. */
export function useDeckDirectory(): DeckDirectory | null {
  const local = useLocalSlideStore();
  const workspaceId = useWorkspaceId();
  const appApi = useAppApi();
  return useMemo(() => local ?? (workspaceId ? new ApiSlideDirectory(appApi.presentations) : null), [local, workspaceId, appApi.presentations]);
}

export { slidesQueryKey };

function useListKey() {
  const workspaceId = useWorkspaceId();
  const preview = usePreviewMode();
  return [...slidesQueryKey, 'list', preview ? 'preview' : workspaceId] as const;
}

export function useDeckList() {
  const directory = useDeckDirectory();
  const preview = usePreviewMode();
  return useQuery({
    queryKey: useListKey(),
    queryFn: () => directory!.list(),
    enabled: !!directory,
    // The preview's decks are local data: no point persisting them in the query cache as well.
    meta: preview ? { persist: false } : undefined,
  });
}

export function useDeckMutations() {
  const directory = useDeckDirectory();
  const listKey = useListKey();
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: listKey });
  const create = useMutation({
    mutationFn: (input: NewDeckInput) => directory!.create(input),
    onSuccess: invalidate,
  });
  /** A deck from a template deck of the workspace (a copy). */
  const fromTemplate = useMutation({
    mutationFn: ({ name, templateId }: { name: string; templateId: string }) => {
      if (!(directory instanceof ApiSlideDirectory)) throw new Error('Workspace templates need a workspace');
      return directory.fromTemplate(name, templateId);
    },
    onSuccess: invalidate,
  });
  const rename = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => directory!.rename(id, name),
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: (id: string) => directory!.remove(id),
    onSuccess: invalidate,
  });
  // Read in the browser (a .pptx's media stored first), then made like any new deck.
  const importFile = useMutation({
    mutationFn: async ({ fileName, bytes, storeMedia }: { fileName: string; bytes: Uint8Array; storeMedia?: StoreMedia }): Promise<{ meta: DeckMeta; warnings: PptxImportWarning[] }> => {
      const read = await readImport(fileName, bytes, storeMedia);
      const meta = await directory!.create({ name: read.name, snapshot: read.snapshot as PresentationSnapshot });
      return { meta, warnings: read.warnings };
    },
    onSuccess: invalidate,
  });
  return { create, fromTemplate, rename, remove, importFile };
}

export type { DeckMeta };
