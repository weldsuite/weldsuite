import { Avatar, AvatarFallback } from '@weldsuite/ui/components/avatar';
import { AgentIcon } from '@/components/agent-icon';
import { MemberAvatar } from '@/components/member-avatar';
import { isImageUrl } from '@/lib/agent-icon';

/**
 * The avatar of a message's author where the row does not say whether it was a
 * person or an agent (a quote, a forward, a search result, a thread). An
 * agent's `authorAvatar` is its icon: an emoji or an icon's name, not the
 * address of a picture.
 */
export function AuthorAvatar({
  author,
  className,
  fallbackClassName,
}: Readonly<{
  author: { authorId?: string | null; authorName?: string | null; authorAvatar?: string | null };
  className?: string;
  fallbackClassName?: string;
}>) {
  if (author.authorAvatar && !isImageUrl(author.authorAvatar)) {
    return (
      <Avatar className={className}>
        <AvatarFallback className={fallbackClassName}>
          <AgentIcon icon={author.authorAvatar} className="size-3/5" />
        </AvatarFallback>
      </Avatar>
    );
  }
  return (
    <MemberAvatar
      userId={author.authorId}
      name={author.authorName}
      picture={author.authorAvatar}
      className={className}
      fallbackClassName={fallbackClassName}
    />
  );
}
