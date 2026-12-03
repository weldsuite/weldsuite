/**
 * Mail group hooks: the workspace's group addresses (info@ …) that deliver into
 * several member mailboxes, and that members may send as.
 *
 * `/api/mail-groups` is not paginated (a workspace has few groups), so one
 * query holds the whole list; the composer filters it per mailbox.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAppApi } from '@/lib/api/use-app-api';
import { mailKeys } from '@/hooks/queries/mail-keys';
import type { CreateMailGroupInput, UpdateMailGroupInput } from '@weldsuite/app-api-client';

/** Every live group of the workspace, by name. */
export function useMailGroups(enabled = true) {
  const { mailGroups } = useAppApi();
  return useQuery({
    queryKey: mailKeys.groups(),
    queryFn: () => mailGroups.list(),
    enabled,
    // The composer reads them on every open; they change rarely.
    staleTime: 60_000,
  });
}

export function useCreateMailGroup() {
  const { mailGroups } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateMailGroupInput) => mailGroups.create(data),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: mailKeys.groupsAll() });
    },
  });
}

export function useUpdateMailGroup() {
  const { mailGroups } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...fields }: { id: string } & UpdateMailGroupInput) => mailGroups.update(id, fields),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: mailKeys.groupsAll() });
    },
  });
}

export function useDeleteMailGroup() {
  const { mailGroups } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => mailGroups.delete(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: mailKeys.groupsAll() });
    },
  });
}
