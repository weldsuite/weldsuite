import { Avatar, AvatarFallback, AvatarImage } from '@weldsuite/ui/components/avatar';
import { MemberAvatar } from '@/components/member-avatar';
import { cn } from '@/lib/utils';

/**
 * Deterministic colored fallback for an assignee avatar — matches Clerk's
 * default identicon style (colored square with the user's initial). Picks
 * one of a small palette based on a stable hash of the id+name so the same
 * user always gets the same color across the app.
 */
const ASSIGNEE_AVATAR_PALETTE = [
  '#0d9488', // teal-600
  '#16a34a', // green-600
  '#2563eb', // blue-600
  '#7c3aed', // violet-600
  '#db2777', // pink-600
  '#dc2626', // red-600
  '#ea580c', // orange-600
  '#ca8a04', // yellow-600
  '#0891b2', // cyan-600
  '#4f46e5', // indigo-600
];

export function assigneeFallbackColor(seed: string): string {
  // An Int32Array slot wraps on every write, exactly like `| 0` did.
  const hash = new Int32Array(1);
  for (let i = 0; i < seed.length; i++) {
    hash[0] = Math.imul(hash[0]!, 31) + seed.codePointAt(i)!;
  }
  const idx = Math.abs(hash[0]!) % ASSIGNEE_AVATAR_PALETTE.length;
  return ASSIGNEE_AVATAR_PALETTE[idx]!;
}

export interface AssigneeAvatarProps {
  id?: string;
  name?: string;
  avatar?: string;
  className?: string;
}

/**
 * Single shared assignee-avatar renderer for the task detail panel —
 * everywhere a workspace member pill is shown (the assigned-row trigger and
 * the picker dropdown items) routes through this so the styling can never drift.
 */
export function AssigneeAvatar({ id, name, avatar, className }: Readonly<AssigneeAvatarProps>) {
  const seed = id || name || '?';
  const bg = assigneeFallbackColor(seed);
  return (
    <MemberAvatar
      userId={id}
      name={name}
      picture={avatar}
      className={cn('h-5 w-5', className)}
      fallbackClassName="text-[10px] text-white font-medium"
      fallbackStyle={{ backgroundColor: bg }}
    />
  );
}

/** The avatar of a linked CRM record (company or person): not a workspace member, so no live member picture. */
export function RecordAvatar({ id, name, avatar, className }: Readonly<AssigneeAvatarProps>) {
  const seed = id || name || '?';
  const bg = assigneeFallbackColor(seed);
  const initial = (name || '?').charAt(0).toUpperCase();
  return (
    <Avatar className={cn('h-5 w-5', className)}>
      <AvatarImage src={avatar} />
      <AvatarFallback
        className="text-[10px] text-white font-medium"
        style={{ backgroundColor: bg }}
      >
        {initial}
      </AvatarFallback>
    </Avatar>
  );
}
