import { useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAppApi } from '@/lib/api/use-app-api';
import { getAppApiUrl } from '@/lib/api/public-env';
import { createDrivePublicLinkApi } from '@weldsuite/core-api-client/domains/drive-public-links';
import { createDocument, fetchDocumentHtml, putDocumentHtml } from '@/lib/documents/api';
import type { DocSnapshot } from '@weldsuite/docs-engine';
import type { DuplicatedFolderDocument } from '@weldsuite/core-api-client/schemas/folders';
import type {
  UnifiedFile,
  DriveFolder,
  DriveFile,
  DriveFilesParams,
  DriveFilesResponse,
  DriveStatsResponse,
  CreateFolderInput,
  CreateFileInput,
  PaginationMeta,
} from '@/lib/api/domains/welddrive';
import type {
  DriveGeneralAccess,
  DriveItemSharing,
  DriveShareRole,
  SharedWithMe,
} from '@weldsuite/core-api-client/schemas/drive-shares';
import type {
  DrivePublicLink,
  DrivePublicLinkAccess,
  DrivePublicLinkState,
  DriveSettings,
  SaveDrivePublicLinkInput,
  UpdateDriveSettingsInput,
} from '@weldsuite/core-api-client/schemas/drive-links';

// ── Query Key Factories ─────────────────────────────────────────────────

export const driveKeys = {
  all: ['drive'] as const,
  files: (params?: DriveFilesParams) => [...driveKeys.all, 'files', params] as const,
  file: (id: string) => [...driveKeys.all, 'file', id] as const,
  folders: (parentId?: string | null) => [...driveKeys.all, 'folders', parentId] as const,
  aggregated: (params?: DriveFilesParams) => [...driveKeys.all, 'aggregated', params] as const,
  stats: () => [...driveKeys.all, 'stats'] as const,
  trash: () => [...driveKeys.all, 'trash'] as const,
  shared: () => [...driveKeys.all, 'shared'] as const,
  sharing: (item: DriveItemRef) => [...driveKeys.all, 'sharing', item.kind, item.id] as const,
  publicLink: (fileId: string) => [...driveKeys.all, 'public-link', fileId] as const,
  settings: () => [...driveKeys.all, 'settings'] as const,
};

/** A Drive file or folder, for the sharing hooks. */
export interface DriveItemRef {
  kind: 'file' | 'folder';
  id: string;
}

// ── File Queries (Generic Store) ────────────────────────────────────────

/** Drive files matching `params`; no params, no request (the page lists from one source at a time). */
export function useDriveFiles(params?: DriveFilesParams) {
  const { files } = useAppApi();
  return useQuery({
    queryKey: driveKeys.files(params),
    queryFn: () => files.list((params ?? {}) as DriveFilesParams) as Promise<{
      success: boolean;
      data: UnifiedFile[];
      pagination: PaginationMeta;
    }>,
    enabled: params !== undefined,
  });
}

/** The most rows the file lists return at once. */
const LIST_PAGE_SIZE = 200;
/** Pages asked for at the same time after the first. */
const LIST_PAGES_AT_ONCE = 4;

interface FilePage {
  data: UnifiedFile[];
  pagination: PaginationMeta;
}

/**
 * Every page of a file list as one page. WeldDrive builds its folders, search
 * and filters from the whole list, so a list cut off after its first page
 * showed folders as empty and never found the older files.
 */
export async function fetchEveryPage<T extends FilePage>(fetchPage: (page: number) => Promise<T>): Promise<T> {
  const first = await fetchPage(1);
  const totalPages = first.pagination?.totalPages ?? 1;
  const pages = [first.data];
  for (let from = 2; from <= totalPages; from += LIST_PAGES_AT_ONCE) {
    const count = Math.min(LIST_PAGES_AT_ONCE, totalPages - from + 1);
    const batch = await Promise.all(Array.from({ length: count }, (_, i) => fetchPage(from + i)));
    pages.push(...batch.map((page) => page.data));
  }
  if (pages.length === 1) return first;
  // A file added while the pages load moves the last row of one page to the next.
  const rows = new Map(pages.flat().map((file) => [`${file.source}-${file.id}`, file]));
  return { ...first, data: [...rows.values()], pagination: { ...first.pagination, hasMore: false } };
}

/** Every Drive file matching `params`, not only the first page; no params, no request. */
export function useEveryDriveFile(params?: DriveFilesParams) {
  const { files } = useAppApi();
  return useQuery({
    queryKey: [...driveKeys.files(params), 'every'] as const,
    queryFn: () =>
      fetchEveryPage(
        (page) =>
          files.list({ ...params, page, pageSize: LIST_PAGE_SIZE }) as Promise<{
            success: boolean;
            data: UnifiedFile[];
            pagination: PaginationMeta;
          }>,
      ),
    enabled: params !== undefined,
  });
}

/** One drive file row by id (a shared `/welddrive?file=` link). */
export function useDriveFile(id: string | null | undefined) {
  const { files } = useAppApi();
  return useQuery({
    queryKey: driveKeys.file(id ?? ''),
    queryFn: () => files.get(id!) as unknown as Promise<{ success: boolean; data: DriveFile }>,
    enabled: !!id,
    retry: false,
  });
}
// ── Folder Queries ──────────────────────────────────────────────────────

/** The folders in `parentId` (null: My Drive). `enabled` keeps it quiet until they are shown. */
export function useDriveFolders(parentId?: string | null, enabled = true) {
  const { folders } = useAppApi();
  return useQuery({
    queryKey: driveKeys.folders(parentId),
    queryFn: () =>
      folders.list(parentId ? { parentId } : {}) as unknown as Promise<{
        success: boolean;
        data: DriveFolder[];
      }>,
    enabled,
  });
}

/** Every folder the caller can see. `enabled` keeps it quiet for a caller who may not read folders. */
export function useAllDriveFolders(enabled = true) {
  const { folders } = useAppApi();
  return useQuery({
    queryKey: [...driveKeys.all, 'all-folders'] as const,
    queryFn: () =>
      folders.listAll() as unknown as Promise<{ success: boolean; data: DriveFolder[] }>,
    enabled,
  });
}

// ── Aggregation Queries ─────────────────────────────────────────────────

/** Every file from every source (`/api/drive/all`); no params, no request. */
export function useAllFiles(params?: DriveFilesParams) {
  const { drive } = useAppApi();
  return useQuery({
    queryKey: driveKeys.aggregated(params),
    queryFn: () =>
      fetchEveryPage(
        (page) => drive.all({ ...params, page, pageSize: LIST_PAGE_SIZE }) as Promise<DriveFilesResponse>,
      ),
    enabled: params !== undefined,
  });
}

export function useDriveStats() {
  const { drive } = useAppApi();
  return useQuery({
    queryKey: driveKeys.stats(),
    queryFn: () => drive.stats() as Promise<DriveStatsResponse>,
  });
}

// ── File Mutations ──────────────────────────────────────────────────────

export function useCreateDriveFile() {
  const queryClient = useQueryClient();
  const { files } = useAppApi();
  return useMutation({
    mutationFn: (data: CreateFileInput) =>
      files.create(data) as unknown as Promise<{ success: boolean; data: DriveFile }>,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: driveKeys.all });
    },
  });
}

export function useUpdateDriveFile() {
  const queryClient = useQueryClient();
  const { files } = useAppApi();
  return useMutation({
    mutationFn: ({
      id,
      ...data
    }: {
      id: string;
      fileName?: string;
      folderId?: string | null;
      isStarred?: boolean;
      isPublic?: boolean;
      description?: string | null;
    }) => files.update(id, data) as unknown as Promise<{ success: boolean; data: DriveFile }>,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: driveKeys.all });
    },
  });
}

export function useDeleteDriveFile() {
  const queryClient = useQueryClient();
  const { files } = useAppApi();
  return useMutation({
    mutationFn: (id: string) => files.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: driveKeys.all });
    },
  });
}

/** `old` with the file `id` starred or unstarred, for any cached `{ data: [...] }` drive list. */
function withStarToggled(old: unknown, id: string): unknown {
  if (!old || typeof old !== 'object' || !('data' in old) || !Array.isArray(old.data)) return old;
  const rows = old.data as Array<{ id?: string; isStarred?: unknown }>;
  if (!rows.some((row) => row?.id === id && typeof row.isStarred === 'boolean')) return old;
  return {
    ...old,
    data: rows.map((row) => (row?.id === id ? { ...row, isStarred: !row.isStarred } : row)),
  };
}

export function useStarDriveFile() {
  const queryClient = useQueryClient();
  const { files } = useAppApi();
  return useMutation({
    mutationFn: (id: string) =>
      files.star(id) as unknown as Promise<{ success: boolean; data: { isStarred: boolean } }>,
    // Flip the star in every cached list right away, so the row shows it
    // without waiting for the refetch.
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: driveKeys.all });
      const snapshots = queryClient.getQueriesData({ queryKey: driveKeys.all });
      queryClient.setQueriesData({ queryKey: driveKeys.all }, (old: unknown) => withStarToggled(old, id));
      return { snapshots };
    },
    onError: (_err, _id, context) => {
      context?.snapshots.forEach(([key, data]) => queryClient.setQueryData(key, data));
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: driveKeys.all });
    },
  });
}

export function useMoveDriveFile() {
  const queryClient = useQueryClient();
  const { files } = useAppApi();
  return useMutation({
    mutationFn: ({ id, folderId }: { id: string; folderId: string | null }) =>
      files.move(id, { folderId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: driveKeys.all });
    },
  });
}

// ── Folder Mutations ────────────────────────────────────────────────────

export function useCreateDriveFolder() {
  const queryClient = useQueryClient();
  const { folders } = useAppApi();
  return useMutation({
    mutationFn: (data: CreateFolderInput) =>
      folders.create(data) as unknown as Promise<{ success: boolean; data: DriveFolder }>,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: driveKeys.all });
    },
  });
}

/**
 * Copies a folder with what is in it. The server copies the files; sheets,
 * documents, boards and presentations are copied here, each through its own
 * module, into the folder their copy belongs in. `failed` counts what could
 * not be copied.
 */
export function useDuplicateDriveFolder() {
  const queryClient = useQueryClient();
  const { files, folders, sheets, docs, boards, presentations } = useAppApi();

  const copyDocument = async ({ kind, id, name, folderId }: DuplicatedFolderDocument): Promise<unknown> => {
    switch (kind) {
      case 'sheet':
        return sheets.create({ name, folderId, copyFromSheetId: id });
      case 'board':
        return boards.create({ name, folderId, fromBoardId: id });
      case 'presentation':
        return presentations.create({ name, folderId, fromPresentationId: id });
      case 'doc': {
        const [{ data }, { withoutCommentThreads }] = await Promise.all([docs.snapshot<DocSnapshot>(id), import('@/app/welddocs/comment-texts')]);
        // The comments' texts are in the original's chat, so the copy starts without them.
        return docs.create({ name, folderId, snapshot: withoutCommentThreads(data.snapshot) });
      }
      case 'page': {
        const [html, copyId] = [await fetchDocumentHtml(id), await createDocument({ name, folderId })];
        try {
          return await putDocumentHtml(copyId, html);
        } catch (error) {
          // An empty page under the original's name would pass for a copy.
          await files.delete(copyId).catch(() => undefined);
          throw error;
        }
      }
    }
  };

  return useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) => {
      const { data } = await folders.duplicate(id, { name });
      let failed = data.filesFailed;
      // One after another: each opens the original's live copy on the server.
      for (const document of data.documents) {
        try {
          await copyDocument(document);
        } catch {
          failed += 1;
        }
      }
      return { folder: data.folder, failed };
    },
    // Also after an error: what was copied before it is there.
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: driveKeys.all });
    },
  });
}

export function useUpdateDriveFolder() {
  const queryClient = useQueryClient();
  const { folders } = useAppApi();
  return useMutation({
    mutationFn: ({
      id,
      ...data
    }: {
      id: string;
      name?: string;
      parentId?: string | null;
      color?: string | null;
      icon?: string | null;
    }) => folders.update(id, data) as unknown as Promise<{ success: boolean; data: DriveFolder }>,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: driveKeys.all });
    },
  });
}

export function useDeleteDriveFolder() {
  const queryClient = useQueryClient();
  const { folders } = useAppApi();
  return useMutation({
    mutationFn: (id: string) => folders.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: driveKeys.all });
    },
  });
}

// ── Sharing ────────────────────────────────────────────────────────────

/** Files and folders teammates shared with the current user (Shared with me). */
export function useSharedWithMe(enabled = true) {
  const { drive } = useAppApi();
  return useQuery({
    queryKey: driveKeys.shared(),
    queryFn: async (): Promise<SharedWithMe> => (await drive.shared()).data,
    enabled,
  });
}

/** Who a file or folder is open to: owner, general access, the people it is shared with. */
export function useDriveItemSharing(item: DriveItemRef | null) {
  const { files, folders } = useAppApi();
  return useQuery({
    queryKey: driveKeys.sharing(item ?? { kind: 'file', id: '' }),
    queryFn: async (): Promise<DriveItemSharing> => {
      const api = item!.kind === 'file' ? files : folders;
      return (await api.sharing(item!.id)).data;
    },
    enabled: !!item,
    retry: false,
  });
}

/**
 * Share an item with a teammate, or change their role. With `notify` they get
 * an in-app notification and a push, with `message` as its note.
 */
export function useShareDriveItem() {
  const queryClient = useQueryClient();
  const { files, folders } = useAppApi();
  return useMutation({
    mutationFn: ({
      item,
      userId,
      role,
      notify,
      message,
    }: {
      item: DriveItemRef;
      userId: string;
      role: DriveShareRole;
      notify?: boolean;
      message?: string;
    }) => (item.kind === 'file' ? files : folders).share(item.id, userId, { role, notify, message }),
    onSuccess: (res, { item }) => {
      queryClient.setQueryData(driveKeys.sharing(item), res.data);
      queryClient.invalidateQueries({ queryKey: driveKeys.all });
    },
  });
}

/** Stop sharing an item with a teammate (yourself: leave it). */
export function useUnshareDriveItem() {
  const queryClient = useQueryClient();
  const { files, folders } = useAppApi();
  return useMutation({
    mutationFn: ({ item, userId }: { item: DriveItemRef; userId: string }) =>
      (item.kind === 'file' ? files : folders).unshare(item.id, userId),
    onSuccess: (res, { item }) => {
      if (res.data) queryClient.setQueryData(driveKeys.sharing(item), res.data);
      queryClient.invalidateQueries({ queryKey: driveKeys.all });
    },
  });
}

/** Change who besides the people it is shared with may open an item. */
export function useSetDriveGeneralAccess() {
  const queryClient = useQueryClient();
  const { files, folders } = useAppApi();
  return useMutation({
    mutationFn: async ({ item, generalAccess }: { item: DriveItemRef; generalAccess: DriveGeneralAccess }): Promise<void> => {
      if (item.kind === 'file') await files.update(item.id, { generalAccess });
      else await folders.update(item.id, { generalAccess });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: driveKeys.all });
    },
  });
}

// ── Public links ───────────────────────────────────────────────────────

/** A file's public link and whether it can have one. Owners and editors only: `enabled` false for anyone else. */
export function useDrivePublicLink(fileId: string | null, enabled = true) {
  const { files } = useAppApi();
  return useQuery({
    queryKey: driveKeys.publicLink(fileId ?? ''),
    queryFn: async (): Promise<DrivePublicLinkState> => (await files.publicLink(fileId!)).data,
    enabled: enabled && !!fileId,
    retry: false,
  });
}

/** Create a file's public link, or change its password, expiry or download switch. */
export function useSaveDrivePublicLink() {
  const queryClient = useQueryClient();
  const { files } = useAppApi();
  return useMutation({
    mutationFn: async ({ fileId, input }: { fileId: string; input: SaveDrivePublicLinkInput }): Promise<DrivePublicLink> =>
      (await files.savePublicLink(fileId, input)).data,
    onSuccess: (link, { fileId }) => {
      queryClient.setQueryData<DrivePublicLinkState>(driveKeys.publicLink(fileId), (state) =>
        state ? { ...state, link } : state,
      );
    },
  });
}

/** Turn a file's public link off. */
export function useDeleteDrivePublicLink() {
  const queryClient = useQueryClient();
  const { files } = useAppApi();
  return useMutation({
    mutationFn: (fileId: string) => files.deletePublicLink(fileId),
    onSuccess: (_, fileId) => {
      queryClient.setQueryData<DrivePublicLinkState>(driveKeys.publicLink(fileId), (state) =>
        state ? { ...state, link: null } : state,
      );
    },
  });
}

/** Settings → Apps → WeldDrive. */
export function useDriveSettings() {
  const { drive } = useAppApi();
  return useQuery({
    queryKey: driveKeys.settings(),
    queryFn: async (): Promise<DriveSettings> => (await drive.settings()).data,
  });
}

/** Turning public links off deletes every link, so every file's link state is read again. */
export function useUpdateDriveSettings() {
  const queryClient = useQueryClient();
  const { drive } = useAppApi();
  return useMutation({
    mutationFn: async (input: UpdateDriveSettingsInput): Promise<DriveSettings> => (await drive.updateSettings(input)).data,
    onSuccess: (settings) => {
      queryClient.setQueryData(driveKeys.settings(), settings);
      void queryClient.invalidateQueries({ queryKey: [...driveKeys.all, 'public-link'] });
    },
  });
}

/** The client of the page a public link opens: no session, no cookies. */
export function useDrivePublicLinkApi() {
  return useMemo(() => createDrivePublicLinkApi({ baseUrl: getAppApiUrl() }), []);
}

/** What a public link opens; `access` once the password was given. Not retried: a 404 or 410 is final. */
export function useDrivePublicLinkView(token: string, access: string | null) {
  const api = useDrivePublicLinkApi();
  return useQuery({
    queryKey: [...driveKeys.all, 'public-view', token, access] as const,
    queryFn: () => api.get(token, access),
    enabled: token !== '',
    retry: false,
    refetchOnWindowFocus: false,
    meta: { persist: false },
  });
}

/** Trade a public link's password for an access token. */
export function useUnlockDrivePublicLink(token: string) {
  const api = useDrivePublicLinkApi();
  return useMutation({
    mutationFn: (password: string): Promise<DrivePublicLinkAccess> => api.unlock(token, password),
  });
}

// ── Trash ──────────────────────────────────────────────────────────────

/** What is in the trash. `enabled` keeps it quiet outside the Trash view. */
export function useDriveTrash(enabled = true) {
  const { drive } = useAppApi();
  return useQuery({
    queryKey: driveKeys.trash(),
    queryFn: async () => {
      const res = await drive.trash();
      return res.data;
    },
    enabled,
  });
}

export function useRestoreDriveFile() {
  const queryClient = useQueryClient();
  const { drive } = useAppApi();
  return useMutation({
    mutationFn: (id: string) => drive.restoreFile(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: driveKeys.all });
    },
  });
}

export function useRestoreDriveFolder() {
  const queryClient = useQueryClient();
  const { drive } = useAppApi();
  return useMutation({
    mutationFn: (id: string) => drive.restoreFolder(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: driveKeys.all });
    },
  });
}

export function usePermanentDeleteDriveFile() {
  const queryClient = useQueryClient();
  const { drive } = useAppApi();
  return useMutation({
    mutationFn: (id: string) => drive.permanentDeleteFile(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: driveKeys.all });
    },
  });
}

export function usePermanentDeleteDriveFolder() {
  const queryClient = useQueryClient();
  const { drive } = useAppApi();
  return useMutation({
    mutationFn: (id: string) => drive.permanentDeleteFolder(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: driveKeys.all });
    },
  });
}

export function useEmptyDriveTrash() {
  const queryClient = useQueryClient();
  const { drive } = useAppApi();
  return useMutation({
    mutationFn: () => drive.emptyTrash(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: driveKeys.all });
    },
  });
}
