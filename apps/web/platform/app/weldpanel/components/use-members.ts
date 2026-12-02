/**
 * Workspace members for the collaboration views: names for comment and
 * annotation authors, and the options of the email recipients picker.
 */

import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useWorkspaceMembers, type WorkspaceMember } from '@/hooks/queries/use-settings-queries';
import { useAuth } from '@/lib/auth';
import { WELDPANEL_SAMPLE_DATA, loadWeldPanelSampleMembers } from '@/lib/dev/weldpanel-sample';

export interface MembersDirectory {
  members: WorkspaceMember[];
  isLoading: boolean;
  /** The caller's own user id. */
  me: string | null;
  /** A member's name (or email), `you` for the caller, `fallback` while unknown. */
  nameOf: (userId: string | null | undefined, labels: { you: string; fallback: string }) => string;
  /** The member with this user id, if they are (still) in the workspace. */
  memberOf: (userId: string | null | undefined) => WorkspaceMember | undefined;
}

export function useMembers(enabled = true): MembersDirectory {
  const { userId } = useAuth();
  const { data, isLoading } = useWorkspaceMembers(1, 100, enabled);
  // With WeldPanel's sample data on (local design work), the sample's people join the members.
  const { data: sampleMembers } = useQuery({
    queryKey: ['weldpanel-sample-members'],
    queryFn: loadWeldPanelSampleMembers,
    enabled: enabled && WELDPANEL_SAMPLE_DATA,
    staleTime: Infinity,
  });
  const members = useMemo<WorkspaceMember[]>(() => [...(data?.data ?? []), ...(sampleMembers ?? [])], [data, sampleMembers]);
  const byId = useMemo(() => new Map(members.map((m) => [m.userId, m])), [members]);
  const nameOf = useCallback(
    (id: string | null | undefined, labels: { you: string; fallback: string }) => {
      if (!id) return labels.fallback;
      if (id === userId) return labels.you;
      const member = byId.get(id);
      return member?.name || member?.email || labels.fallback;
    },
    [byId, userId],
  );
  const memberOf = useCallback((id: string | null | undefined) => (id ? byId.get(id) : undefined), [byId]);
  return { members, isLoading, me: userId ?? null, nameOf, memberOf };
}
