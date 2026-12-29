import { useQuery } from '@tanstack/react-query';
import { isApiError } from '@weldsuite/api-client';
import type { WorkKind } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { recordPagePath } from '@weldsuite/app-api-client/schemas/record-links';
import { useAppApi } from '@/lib/api/use-app-api';

/** The app a kind of work belongs to (its icon and name). */
export const WORK_APP: Record<WorkKind, { code: string; name: string }> = {
  sheet: { code: 'weldsheets', name: 'WeldSheets' },
  presentation: { code: 'weldslides', name: 'WeldSlides' },
  board: { code: 'weldboard', name: 'WeldBoard' },
};

/** The item's own page. */
export function workPath(kind: WorkKind, id: string): string {
  return recordPagePath(kind, id) ?? '/';
}

export interface WorkItem {
  /** `missing`: deleted, or not shared with this person (the API does not say which). */
  status: 'loading' | 'ok' | 'missing' | 'unknown';
  name: string | null;
  updatedAt: string | null;
  updatedById: string | null;
  /** The drive file whose sharing decides who opens it; null for one of a project, which follows the project. */
  fileId: string | null;
  /** This person may share it. */
  canShare: boolean;
}

interface ItemRecord {
  name: string;
  updatedAt?: string | null;
  updatedById?: string | null;
  fileId?: string | null;
  projectId?: string | null;
  role?: 'owner' | 'editor' | 'viewer';
}

/** How long a card trusts what it read about its item. */
const STALE_MS = 60_000;

export const workItemKey = (kind: WorkKind, id: string) => ['weldagent', 'work', kind, id] as const;

/** What the item is now: its name, and who changed it last. */
export function useWorkItem(kind: WorkKind, id: string, enabled = true): WorkItem {
  const api = useAppApi();
  const query = useQuery({
    queryKey: workItemKey(kind, id),
    enabled,
    staleTime: STALE_MS,
    retry: false,
    queryFn: async (): Promise<ItemRecord | null> => {
      const read = { sheet: api.sheets, presentation: api.presentations, board: api.boards }[kind];
      try {
        const { data } = await read.get(id);
        return data;
      } catch (error) {
        if (isApiError(error) && (error.status === 404 || error.status === 403)) return null;
        throw error;
      }
    },
  });
  const { data } = query;
  let status: WorkItem['status'] = 'loading';
  if (data) status = 'ok';
  else if (data === null) status = 'missing';
  else if (query.isError || !enabled) status = 'unknown';
  return {
    status,
    name: data?.name ?? null,
    updatedAt: data?.updatedAt ?? null,
    updatedById: data?.updatedById ?? null,
    fileId: data?.projectId ? null : (data?.fileId ?? null),
    canShare: data?.role === 'owner' || data?.role === 'editor',
  };
}
