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
 * its icon. `onlineLabel` puts a green presence dot on it (the customer has
 * the widget open), named by that label for screen readers and on hover.
 * `variant="mail"` is WeldMail's sender avatar (a larger rounded square with
 * one initial), for email conversations drawn as WeldMail draws a thread.
 */
export function MessageAvatar({
  label,
  authorId,
  memberPicture,
  isVisitor,
  isBot,
  onlineLabel,
  variant = 'chat',
}: Readonly<{
  label: string;
  authorId?: string | null;
  memberPicture?: string | null;
  isVisitor: boolean;
  isBot: boolean;
  onlineLabel?: string;
  variant?: 'chat' | 'mail';
}>) {
  const mail = variant === 'mail';
  const isAgent = !isVisitor && !isBot;
  const avatar = (
    <MemberAvatar
      userId={isAgent ? authorId : null}
      name={label}
      picture={isVisitor ? null : memberPicture}
      title={label}
      maxInitials={mail ? 1 : 2}
      className={mail ? 'size-[28px] flex-shrink-0 rounded-[calc(32%+1px)]' : 'w-6 h-6 flex-shrink-0'}
      fallbackClassName={mail ? 'text-white text-sm font-medium' : 'text-white font-semibold text-[10px]'}
      fallbackStyle={{ backgroundColor: getAvatarColor(label) }}
      fallback={isBot ? <Bot className={mail ? 'size-4' : 'h-3 w-3'} /> : undefined}
    />
  );
  if (!onlineLabel) return avatar;
  return (
    <span className="relative inline-flex flex-shrink-0" data-testid="desk-inbox-visitor-online">
      {avatar}
      <span
        className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-background"
        title={onlineLabel}
        aria-hidden
      />
      <span className="sr-only">{onlineLabel}</span>
    </span>
  );
}
