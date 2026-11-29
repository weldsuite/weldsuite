import { MemberAvatar } from '@/components/member-avatar';
import { cn } from '@/lib/utils';

/** Initials (or the picture) of a person; decorative, the name is always written next to it. */
export function PersonAvatar({
  name,
  avatar,
  userId,
  className,
}: Readonly<{ name: string; avatar?: string | null; userId?: string | null; className?: string }>) {
  return (
    <MemberAvatar
      aria-hidden
      userId={userId}
      name={name}
      picture={avatar}
      className={cn('size-6 shrink-0', className)}
      fallbackClassName="bg-muted text-[10px] font-semibold text-foreground/80"
    />
  );
}
