import { useMemo, useState } from 'react';
import { Globe, Lock } from 'lucide-react';
import { toast } from 'sonner';
import type { DriveItemSharing } from '@weldsuite/core-api-client/schemas/drive-shares';
import { Button } from '@weldsuite/ui/components/button';
import { fill } from '@/components/weldagent/visuals/fill';
import type { WorkItem } from '@/components/weldagent/work/work-item';
import { getWorkStrings } from '@/components/weldagent/work/work-text';
import { useDriveItemSharing, useShareDriveItem } from '@/hooks/queries/use-drive-queries';
import { useChannel, useChannelMembers, type ChatChannel, type ChatChannelMember } from '@/hooks/queries/use-weldchat-queries';
import { useUser } from '@/lib/auth';
import { groupDmName, withOtherMembers } from '../lib/other-members';

/** People a click shares with at most; a larger channel is shared from the item's own Share button. */
export const SHARE_AT_ONCE = 50;

/** The people of the conversation who cannot open the item yet. */
export function withoutAccess(members: readonly ChatChannelMember[], sharing: DriveItemSharing): string[] {
  if (sharing.effectiveGeneralAccess !== 'restricted') return [];
  const have = new Set([sharing.owner?.userId, ...[...sharing.shares, ...sharing.inherited].map((share) => share.userId)]);
  return members.filter((m) => m.memberType !== 'agent' && !have.has(m.userId)).map((m) => m.userId);
}

/** `#support`, or the people of a direct message. */
function roomName(channel: ChatChannel, userId: string | undefined): string {
  if (channel.type === 'entity') return channel.entityDisplayName || channel.name || '';
  if (channel.type === 'dm' || channel.type === 'group') return groupDmName(withOtherMembers(channel, userId), '');
  return `#${channel.name ?? ''}`;
}

/**
 * Under a card in a conversation, for whoever may share the item: who here can
 * open it, and one click to share it (view only) with the ones who cannot.
 */
export function WorkSharing({ item, channelId }: Readonly<{ item: WorkItem; channelId: string }>) {
  if (!item.canShare || !item.fileId) return null;
  return <Sharing fileId={item.fileId} channelId={channelId} />;
}

function Sharing({ fileId, channelId }: Readonly<{ fileId: string; channelId: string }>) {
  const t = getWorkStrings();
  const { user } = useUser();
  const file = useMemo(() => ({ kind: 'file' as const, id: fileId }), [fileId]);
  const sharing = useDriveItemSharing(file).data;
  const members = useChannelMembers(channelId).data?.data;
  const channel = useChannel(channelId).data?.data;
  const { mutateAsync: share } = useShareDriveItem();
  const [busy, setBusy] = useState(false);
  if (!sharing || !members || !channel) return null;

  const people = members.filter((m) => m.memberType !== 'agent');
  const missing = withoutAccess(members, sharing);
  const name = roomName(channel, user?.id);
  // A conversation with yourself (and agents) has nobody to share with.
  if (people.every((m) => m.userId === user?.id) || !name) return null;

  const direct = channel.type === 'dm' || channel.type === 'group';
  let line = fill(direct ? t.directOpen : t.roomOpen, { name });
  if (missing.length > 0) line = missing.length === people.length - 1 ? t.onlyYou : t.notEveryone;
  const Icon = missing.length > 0 ? Lock : Globe;

  const shareWithAll = async () => {
    setBusy(true);
    const results = await Promise.allSettled(missing.map((userId) => share({ item: file, userId, role: 'viewer' })));
    setBusy(false);
    if (results.some((result) => result.status === 'rejected')) toast.error(t.shareFailed);
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3.5 py-2 text-xs text-muted-foreground" data-testid="work-sharing">
      <span className="flex min-w-0 items-center gap-1.5">
        <Icon className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 truncate" aria-live="polite">
          {line}
        </span>
      </span>
      {missing.length > 0 && missing.length <= SHARE_AT_ONCE && (
        <Button size="sm" variant="outline" className="h-7 max-w-full truncate px-2.5 text-xs" disabled={busy} onClick={() => void shareWithAll()}>
          {fill(t.share, { name })}
        </Button>
      )}
    </div>
  );
}
