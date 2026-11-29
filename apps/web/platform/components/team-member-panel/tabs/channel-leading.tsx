import type * as React from 'react';
import { Hash, Lock } from 'lucide-react';
import { MemberAvatar } from '@/components/member-avatar';
import { cn } from '@/lib/utils';

/** `memberUserId` is the member this tab is about: a one-to-one DM the two share is a DM with them. */
export function channelLeading(
  type: 'public' | 'private' | 'dm',
  name: string,
  memberCount: number,
  memberUserId: string,
): React.ReactNode {
  if (type !== 'dm') return <ChannelAvatar type={type} />;
  if (memberCount > 2) return <GroupDmAvatar name={name} />;
  return <DmAvatar name={name} userId={memberUserId} />;
}

function ChannelAvatar({ type }: Readonly<{ type: 'public' | 'private' | 'dm' }>) {
  if (type === 'public') {
    return (
      <span className="h-5 w-5 rounded-[6px] bg-muted flex items-center justify-center text-muted-foreground">
        <Hash className="h-3 w-3" />
      </span>
    );
  }
  return (
    <span className="h-5 w-5 rounded-[6px] bg-muted flex items-center justify-center text-muted-foreground">
      <Lock className="h-3 w-3" />
    </span>
  );
}

function DmAvatar({ name, userId }: Readonly<{ name: string; userId: string }>) {
  return <MemberAvatar userId={userId} name={name} className="h-5 w-5" fallbackClassName="text-[9px]" />;
}

/** A group DM shows two overlapping avatars: the first member in front, the second behind. */
const GROUP_DM_AVATAR_SLOTS = [
  { slot: 'front', position: 'top-0 left-0 z-10' },
  { slot: 'back', position: 'bottom-0 right-0' },
] as const;

function GroupDmAvatar({ name }: Readonly<{ name: string }>) {
  const parts = name.split(/[,&]+/).map((s) => s.trim()).filter(Boolean);
  const visible = parts.slice(0, 2);
  if (visible.length === 0) visible.push('?', '?');
  else if (visible.length === 1) visible.push(visible[0]!);
  return (
    <div className="relative h-5 w-5 flex-shrink-0">
      {GROUP_DM_AVATAR_SLOTS.map(({ slot, position }, i) => (
        <MemberAvatar
          key={slot}
          name={visible[i]}
          className={cn('h-[13px] w-[13px] absolute border border-background', position)}
          fallbackClassName="text-[7px]"
        />
      ))}
    </div>
  );
}
