/**
 * The avatar of the workspace member behind a report, a comment, a version or
 * an annotation, by the user id the record carries: their profile picture, or
 * their initials ("?" once they have left the workspace). People a project has
 * seen are not members; they are drawn with `VisitorAvatar`.
 */

import { cn } from '@weldsuite/ui/lib/utils';
import { MemberAvatar } from '@/components/member-avatar';
import { useMembers } from './use-members';

export function PanelMemberAvatar({ userId, className }: Readonly<{ userId: string; className?: string }>) {
  const { memberOf } = useMembers();
  const member = memberOf(userId);
  return (
    <MemberAvatar
      userId={userId}
      name={member?.name}
      email={member?.email}
      picture={member?.picture}
      className={cn('size-6 shrink-0', className)}
      fallbackClassName="bg-muted text-[10px] font-semibold text-foreground/80"
      aria-hidden
    />
  );
}
