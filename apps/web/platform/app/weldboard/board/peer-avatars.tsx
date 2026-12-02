import { useSyncExternalStore } from 'react';
import type { BoardPeer } from '@weldsuite/board-engine';
import { CollabPresence } from '@/components/collab-peer-avatar';
import { Button } from '@weldsuite/ui/components/button';
import { DropdownMenuItem, DropdownMenuLabel } from '@weldsuite/ui/components/dropdown-menu';
import { useI18n } from '@/lib/i18n/provider';
import type { BoardController } from '../editor/model/board-controller';

/** The others on the board, one avatar per person; each one's menu goes to them or follows them. */
export function PeerAvatars({ controller: c, peers }: { controller: BoardController; peers: BoardPeer[] }) {
  // `peers` changes only with the roster; following someone is the controller's.
  useSyncExternalStore(c.subscribe, c.getVersion);
  const { t, format } = useI18n();
  const tp = t.weldboard.editor.peers;
  return (
    <CollabPresence
      peers={peers}
      label={tp.collaborators}
      formatMore={(count) => format(tp.others, { count })}
      menu={(peer) => (
        <>
          <DropdownMenuLabel>{peer.name}</DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => c.goToPeer(peer.clientId)}>{format(tp.goTo, { name: peer.name })}</DropdownMenuItem>
          {c.following === peer.clientId ? (
            <DropdownMenuItem onSelect={() => c.follow(null)}>{tp.stopFollowing}</DropdownMenuItem>
          ) : (
            <DropdownMenuItem onSelect={() => c.follow(peer.clientId)}>{tp.follow}</DropdownMenuItem>
          )}
        </>
      )}
    />
  );
}

/** A banner while someone is presenting or being followed. */
export function FollowBanner({ controller: c, peers }: { controller: BoardController; peers: BoardPeer[] }) {
  useSyncExternalStore(c.subscribe, c.getVersion);
  const { t, format } = useI18n();
  const tp = t.weldboard.editor.peers;
  const followed = c.following ? peers.find((p) => p.clientId === c.following) : undefined;
  const presenter = peers.find((p) => p.presence?.presenting);
  if (followed) {
    return (
      <div className="pointer-events-auto flex items-center gap-2 rounded-full px-3 py-1 text-sm text-white shadow" style={{ backgroundColor: followed.color }}>
        {format(tp.following, { name: followed.name })}
        <Button size="sm" variant="secondary" className="h-6 px-2 text-xs" onClick={() => c.follow(null)}>
          {tp.stopFollowing}
        </Button>
      </div>
    );
  }
  if (presenter && !c.presenting) {
    return (
      <div className="pointer-events-auto flex items-center gap-2 rounded-full border bg-background px-3 py-1 text-sm shadow">
        {format(tp.presenting, { name: presenter.name })}
        <Button size="sm" className="h-6 px-2 text-xs" onClick={() => c.follow(presenter.clientId)}>
          {tp.join}
        </Button>
      </div>
    );
  }
  return null;
}
