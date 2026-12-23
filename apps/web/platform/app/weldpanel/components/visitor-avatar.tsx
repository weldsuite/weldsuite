/**
 * The generated avatar of a visitor or a group in WeldPanel: white initials on
 * the colour WeldSuite gives that name everywhere, like the avatar WeldMail and
 * WeldMeet generate for a new contact. It is computed from the name, so nothing
 * is stored and everyone a project has already seen has one too. Visitors are
 * not workspace members, so this is the raw `Avatar`, not `MemberAvatar`.
 */

import { Avatar, AvatarFallback } from '@weldsuite/ui/components/avatar';
import { cn } from '@weldsuite/ui/lib/utils';
import { getAvatarColor } from '@/components/shared/conversation-list/utils';

/** First letters of the first and last word: "Lotte van Dijk" → "LD", "anna@acme.nl" → "A". */
export function visitorInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? '') + (words.length > 1 ? (words.at(-1)?.[0] ?? '') : '')).toUpperCase() || '?';
}

/** The avatar for `name`; set a different size with `className` (`size-[18px]`). */
export function VisitorAvatar({ name, className }: Readonly<{ name: string; className?: string }>) {
  return (
    <Avatar className={cn('size-[22px] shrink-0', className)} aria-hidden>
      <AvatarFallback className="text-[10px] font-semibold text-white" style={{ backgroundColor: getAvatarColor(name) }}>
        {visitorInitials(name)}
      </AvatarFallback>
    </Avatar>
  );
}
