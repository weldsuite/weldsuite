import { Bot } from 'lucide-react';
import { MemberAvatar } from '@/components/member-avatar';

const AVATAR_COLORS = [
  '#4F46E5', '#7C3AED', '#EC4899', '#EF4444', '#F97316',
  '#EAB308', '#22C55E', '#14B8A6', '#06B6D4', '#3B82F6',
];

/** A stable color per name, for the initials of someone without a picture. */
export function getAvatarColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.codePointAt(i)! + ((hash << 5) - hash);
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length]!;
}

/**
 * A message's author. An agent (staff) is a workspace member: their live
 * picture, by user id. A visitor or a bot is not: no lookup, and a bot shows
 * its icon.
 */
export function MessageAvatar({
  label,
  authorId,
  memberPicture,
  isVisitor,
  isBot,
}: Readonly<{
  label: string;
  authorId?: string | null;
  memberPicture?: string | null;
  isVisitor: boolean;
  isBot: boolean;
}>) {
  const isAgent = !isVisitor && !isBot;
  return (
    <MemberAvatar
      userId={isAgent ? authorId : null}
      name={label}
      picture={isVisitor ? null : memberPicture}
      title={label}
      className="w-6 h-6 flex-shrink-0"
      fallbackClassName="text-white font-semibold text-[10px]"
      fallbackStyle={{ backgroundColor: getAvatarColor(label) }}
      fallback={isBot ? <Bot className="h-3 w-3" /> : undefined}
    />
  );
}
