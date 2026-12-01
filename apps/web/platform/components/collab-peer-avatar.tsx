import type { ReactNode } from 'react';
import { PresenceAvatars } from '@weldsuite/ui/components/presence-avatars';
import { MemberAvatar } from '@/components/member-avatar';

/** Someone else in a live document (WeldDocs, WeldSheets, WeldBoard, WeldKnow), with the color of their cursor. */
export interface CollabPeer {
  userId: string;
  name: string;
  picture?: string | null;
  color: string;
  /** False for someone who can only read; their name then says so. */
  canEdit?: boolean;
}

/** A co-editor's avatar: their member picture, ringed and (without a picture) filled in their cursor color. */
export function CollabPeerAvatar({ peer }: Readonly<{ peer: CollabPeer }>) {
  return (
    <MemberAvatar
      userId={peer.userId}
      name={peer.name}
      picture={peer.picture}
      className="size-7 border-2 border-background"
      style={{ boxShadow: `0 0 0 2px ${peer.color}` }}
      fallbackClassName="text-[10px] font-medium text-white"
      fallbackStyle={{ backgroundColor: peer.color }}
    />
  );
}

interface CollabPresenceProps<P extends CollabPeer> {
  /** The others in the room; a person with several tabs open shows once. */
  peers: readonly P[];
  /** Names the row for screen readers ("People in this document"). */
  label: string;
  /** The name of someone who can only read, e.g. "Ada (viewing)". */
  viewingLabel?: (name: string) => string;
  /** Clicking an avatar: go to where that person is. */
  onSelect?: (peer: P) => void;
  /** The items of a menu each avatar opens instead of `onSelect`. */
  menu?: (peer: P) => ReactNode;
  formatMore?: (count: number) => string;
  className?: string;
}

/** Who else is in a live document, live: their avatars in their cursor colors. */
export function CollabPresence<P extends CollabPeer>({
  peers,
  label,
  viewingLabel,
  onSelect,
  menu,
  formatMore,
  className,
}: Readonly<CollabPresenceProps<P>>) {
  return (
    <PresenceAvatars
      label={label}
      formatMore={formatMore}
      className={className}
      people={peers.map((peer) => ({
        id: peer.userId,
        label: peer.canEdit === false && viewingLabel ? viewingLabel(peer.name) : peer.name,
        avatar: <CollabPeerAvatar peer={peer} />,
        onSelect: onSelect ? () => onSelect(peer) : undefined,
        menu: menu?.(peer),
      }))}
    />
  );
}
