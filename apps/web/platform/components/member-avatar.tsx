import type { CSSProperties, ReactNode } from 'react';
import { Avatar, AvatarFallback, AvatarImage } from '@weldsuite/ui/components/avatar';
import { useMemberAvatar } from '@/hooks/use-member-avatar';

/** First letters of the first two words: "Ada Lovelace" → "AL"; with `max` 1, "A". */
export function memberInitials(name: string | null | undefined, max: 1 | 2 = 2): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  return words
    .slice(0, max)
    .map((word) => word.charAt(0).toUpperCase())
    .join('');
}

export interface MemberAvatarProps {
  /** The member's user id (or workspace member id). The current user's own id works too. */
  userId?: string | null;
  /** Their name, for the initials and the image's alt text. */
  name?: string | null;
  /**
   * Their email, for rows without a user id (a mail recipient, an attendee):
   * finds a member by it, and gives the initials when there is no name.
   */
  email?: string | null;
  /** A picture the row carries (e.g. a message's `authorAvatar`), shown until the live one loads. */
  picture?: string | null;
  /** Sizes the avatar (`size-6`, `h-8 w-8`, ...); leave the radius to the component. */
  className?: string;
  /** Inline style for the avatar itself, e.g. a co-editor's colored ring. */
  style?: CSSProperties;
  fallbackClassName?: string;
  fallbackStyle?: CSSProperties;
  /** Replaces the initials, e.g. with an icon. */
  fallback?: ReactNode;
  /** How many letters the initials have at most: 2 by default, 1 in WeldMail. */
  maxInitials?: 1 | 2;
  /** Names the image for screen readers; it is decorative (empty alt) by default. */
  alt?: string;
  title?: string;
  'aria-hidden'?: boolean;
}

/**
 * A person's avatar with their current picture: for a workspace member, the
 * one they set in profile settings, looked up by user id or email (see
 * `useMemberAvatar`); for anyone else, the picture the row carries. Use it for
 * every avatar of a person (teammates, the signed-in user, mail and meeting
 * participants), never the raw `Avatar` with a picture from the row.
 */
export function MemberAvatar({
  userId,
  name,
  email,
  picture,
  className,
  style,
  fallbackClassName,
  fallbackStyle,
  fallback,
  maxInitials = 2,
  alt,
  title,
  'aria-hidden': ariaHidden,
}: Readonly<MemberAvatarProps>) {
  const src = useMemberAvatar(userId, picture, email);
  return (
    <Avatar className={className} style={style} title={title} aria-hidden={ariaHidden}>
      {src && <AvatarImage src={src} alt={alt} />}
      <AvatarFallback className={fallbackClassName} style={fallbackStyle}>
        {fallback ?? memberInitials(name || email, maxInitials)}
      </AvatarFallback>
    </Avatar>
  );
}
