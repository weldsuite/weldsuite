import { MemberAvatar } from '@/components/member-avatar';

/** Someone else in a live document (WeldDocs, WeldSheets, WeldBoard), with the color of their cursor. */
export interface CollabPeer {
  userId: string;
  name: string;
  picture?: string | null;
  color: string;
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
