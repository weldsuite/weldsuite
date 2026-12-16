import { cn } from '@/lib/utils';
import { Button } from '@weldsuite/ui/components/button';
import { useAuth } from '@/lib/auth';
import { useToggleReaction } from '@/hooks/queries/use-weldchat-queries';
import { useI18n } from '@/lib/i18n/provider';

interface ReactionBarProps {
  reactions: Record<string, string[]>;
  messageId: string;
  channelId: string;
  /** The bubble's side: your own messages' reactions go on the right. */
  align?: 'start' | 'end';
  /** Over the bottom edge of the bubble (or the last file), 12px in from its corner, as in the mobile apps. */
  overlap?: boolean;
}

/** Your reaction: blue, a tenth over the page colour, opaque as it sits over the bubble's edge. */
const MINE_FILL = '[background:linear-gradient(rgb(37_99_235/0.1),rgb(37_99_235/0.1)),var(--color-background)]';

/**
 * A message's reactions as the WeldChat mobile apps draw them: pills with the
 * emoji and the count on the page colour, a thin border and a 2.5px ring of
 * the page colour that keeps them apart from the bubble; yours in blue.
 */
export function ReactionBar({
  reactions,
  messageId,
  channelId,
  align = 'start',
  overlap = false,
}: Readonly<ReactionBarProps>) {
  const { userId } = useAuth();
  const { t, format } = useI18n();
  const { mutate: toggleReaction } = useToggleReaction();

  return (
    <div
      className={cn('relative z-[1] flex flex-wrap gap-[5px]', align === 'end' && 'justify-end', overlap && 'px-3')}
      // Over the edge: the pills reach 3px onto the bubble, their ring 5px.
      style={{ marginTop: overlap ? -3 : 6 }}
    >
      {Object.entries(reactions).map(([emoji, userIds]) => {
        const hasReacted = userId ? userIds.includes(userId) : false;
        return (
          <Button
            key={emoji}
            variant="ghost"
            data-testid="chat-reaction"
            // An emoji and a bare number say little to a screen reader; pressed = you reacted.
            aria-label={format(t.weldchat.messageActionsBar.reactionChip, { emoji, count: userIds.length })}
            aria-pressed={hasReacted}
            onClick={() => {
              toggleReaction({ messageId, channelId, emoji, hasReacted });
              requestAnimationFrame(() =>
                window.dispatchEvent(new Event('weldchat-focus-input')),
              );
            }}
            className={cn(
              // `h-6` overrides the Button's default `h-9`, which made the pill
              // 36px tall and pushed the next message down.
              'inline-flex items-center gap-1 h-6 px-2 py-0 rounded-full leading-none border shadow-[0_0_0_2.5px_var(--color-background)] transition-[filter]',
              hasReacted
                ? cn(MINE_FILL, 'border-blue-600/40 hover:brightness-95')
                : 'bg-background border-[#EBEBEB] hover:bg-background hover:brightness-95 dark:border-[#34373D] dark:hover:bg-background',
            )}
          >
            <span className="text-[13px]">{emoji}</span>
            <span className={cn('font-mono text-xs tabular-nums', hasReacted ? 'text-blue-600' : 'text-muted-foreground')}>{userIds.length}</span>
          </Button>
        );
      })}
    </div>
  );
}
