import { MemberAvatar } from '@/components/member-avatar';
import { cn } from '@/lib/utils';
import type { RecipientColor } from '../lib/recipient-colors';

/**
 * Beside one line of text, or as tall as the name with the email under it. In
 * the recipient list that depends on its width: a wide one has a column for the
 * email, so the name stands alone.
 */
const AVATAR_SIZE = {
  line: 'size-6 text-xs',
  lines: 'size-8 text-sm',
  row: 'size-6 text-xs @max-[640px]:size-8 @max-[640px]:text-sm',
} as const;

interface RecipientAvatarProps {
  label: string;
  email?: string | null;
  color: RecipientColor;
  size: keyof typeof AVATAR_SIZE;
}

/**
 * A recipient's picture, else their initials, ringed in the colour their fields
 * have on the pages. The margin is the ring's width, so the ring lines up with
 * the text above.
 */
export function RecipientAvatar({ label, email, color, size }: Readonly<RecipientAvatarProps>) {
  return (
    <MemberAvatar
      aria-hidden
      name={label}
      email={email}
      className={cn('mx-[2.5px] shrink-0', AVATAR_SIZE[size])}
      style={{ boxShadow: `0 0 0 1px var(--background), 0 0 0 2.5px ${color.border}` }}
      fallbackClassName="text-[length:inherit] font-medium"
      fallbackStyle={{ background: color.fill, color: color.border }}
    />
  );
}
