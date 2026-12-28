
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useMemo } from 'react';
import { useUser } from '@/lib/auth';
import { useCurrentUserAvatar } from '@/hooks/use-member-avatar';
import { NotesView } from '@/components/weldcrm/notes/notes-view';
import { useNotes } from '@/hooks/queries/use-notes-queries';
import { useWorkspaceMembers } from '@/hooks/queries/use-settings-queries';
import { CrmNotesSkeleton } from '@/app/weldcrm/skeletons';

type RecordKind = 'company' | 'person';

interface NoteActivity {
  id: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
  isFavorite?: boolean;
  contactId?: string;
  contactAvatarUrl?: string;
  customerId?: string;
  customerAvatarUrl?: string;
  relatedTo?: string;
  relatedToId?: string;
  relatedToName?: string;
  assignedToId?: string;
  createdBy?: string;
  assignedTo?: string;
}

function resolveRecord(activity: NoteActivity): {
  kind?: RecordKind;
  id?: string;
  avatar?: string;
} {
  if (activity.contactId) {
    return {
      kind: 'person',
      id: activity.contactId,
      avatar: activity.contactAvatarUrl,
    };
  }
  if (activity.customerId) {
    return {
      kind: 'company',
      id: activity.customerId,
      avatar: activity.customerAvatarUrl,
    };
  }
  if (activity.relatedTo === 'person' || activity.relatedTo === 'contact') {
    return { kind: 'person', id: activity.relatedToId, avatar: activity.contactAvatarUrl };
  }
  if (activity.relatedTo === 'company' || activity.relatedTo === 'customer') {
    return { kind: 'company', id: activity.relatedToId, avatar: activity.customerAvatarUrl };
  }
  return {};
}

export default function NotesPage() {
  const { user } = useUser();
  const selfAvatar = useCurrentUserAvatar();
  const { data, isPending, isError, refetch } = useNotes({ limit: 100 });
  const { data: membersData } = useWorkspaceMembers(1, 100);

  // Lookup by Clerk user ID. Falls back to workspace_members row ID for
  // the few legacy activities that were written with the row id instead.
  const memberById = useMemo(() => {
    const map = new Map<string, { name?: string; picture?: string }>();
    (membersData?.data || []).forEach((m) => {
      const info = { name: m.name ?? undefined, picture: m.picture ?? undefined };
      if (m.userId) map.set(m.userId, info);
      if (m.id) map.set(m.id, info);
    });
    return map;
  }, [membersData]);

  const notes = useMemo(() => {
    if (!data?.data) return [];
    // Best-effort author resolution for the current Clerk user. Lets
    // self-authored notes render correctly even when the workspace_members
    // fetch is empty (e.g. user lacks team:read or hasn't been synced yet).
    const currentUserName =
      user?.fullName ||
      user?.firstName ||
      user?.primaryEmailAddress?.emailAddress ||
      undefined;

    return (data.data as unknown as NoteActivity[]).map((activity) => {
      const authorId = activity.assignedToId || activity.createdBy;
      const isCurrentUser = !!user?.id && authorId === user.id;
      const member = authorId ? memberById.get(authorId) : undefined;
      const record = resolveRecord(activity);

      const authorName = isCurrentUser
        ? currentUserName ?? member?.name
        : member?.name ?? activity.assignedTo ?? undefined;
      const authorAvatar = isCurrentUser
        ? selfAvatar ?? member?.picture
        : member?.picture ?? undefined;

      return {
        id: activity.id,
        content: activity.description || '',
        createdAt: new Date(activity.createdAt),
        updatedAt: new Date(activity.updatedAt),
        isPinned: !!activity.isFavorite,
        recordKind: record.kind,
        recordId: record.id,
        recordName: activity.relatedToName,
        recordAvatar: record.avatar,
        authorId,
        authorName,
        authorAvatar,
      };
    });
  }, [data, memberById, user, selfAvatar]);

  // `isPending` rather than `isLoading`: while the persisted query cache is
  // still restoring after a reload the query is idle (`isLoading` false) with
  // no data, and NotesView snapshots `initialNotes`, so it would stay empty.
  if (isPending) return <CrmNotesSkeleton />;
  if (isError && !data) {
    return (
      <div className="p-6">
        <ErrorState onRetry={() => void refetch()} />
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto">
      <NotesView initialNotes={notes} />
    </div>
  );
}
