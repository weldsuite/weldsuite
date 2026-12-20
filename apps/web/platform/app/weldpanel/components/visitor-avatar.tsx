/**
 * A visitor's or a group's initials in WeldPanel's lists, drawn like a person
 * in WeldCRM's lists: 22px, a hairline border, the muted fill. Visitors are
 * not workspace members, so this is the raw `Avatar`, not `MemberAvatar`.
 */

import { Avatar, AvatarFallback } from '@weldsuite/ui/components/avatar';
import { cn } from '@weldsuite/ui/lib/utils';

/** First letters of the first and last word: "Lotte van Dijk" → "LD", "anna@acme.nl" → "A". */
export function visitorInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? '') + (words.length > 1 ? (words.at(-1)?.[0] ?? '') : '')).toUpperCase() || '?';
}

/** The avatar for `name`; set a different size with `className` (`size-[18px]`). */
export function VisitorAvatar({ name, className }: Readonly<{ name: string; className?: string }>) {
  return (
    <Avatar className={cn('size-[22px] shrink-0 border border-border', className)} aria-hidden>
      <AvatarFallback className="bg-muted text-[10px] font-medium">{visitorInitials(name)}</AvatarFallback>
    </Avatar>
  );
}
