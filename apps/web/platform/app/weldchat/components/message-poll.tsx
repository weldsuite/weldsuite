import { useMemo } from 'react';
import { Check } from 'lucide-react';
import { toast } from 'sonner';
import { getLocale } from '@weldsuite/i18n';
import { plural } from '@weldsuite/i18n/plural';
import { Button } from '@weldsuite/ui/components/button';
import { useVoteOnPoll } from '@/hooks/queries/use-weldchat-queries';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import {
  chosenOptions,
  readMessagePoll,
  toggleOption,
  voterCount,
  type MessagePoll as Poll,
} from '../lib/message-poll';

/** Voters named under an option; the rest are counted. */
const NAMED_VOTERS = 3;

interface MessagePollProps {
  message: { id: string; parentId?: string | null; metadata?: unknown; _optimistic?: boolean };
  channelId: string;
  membersMap?: Map<string, string>;
}

/**
 * The options of a poll message, under its question. A click votes, a second
 * click takes the vote back; each option shows its share and who chose it.
 */
export function MessagePoll(props: Readonly<MessagePollProps>) {
  const { metadata } = props.message;
  const poll = useMemo(() => readMessagePoll(metadata), [metadata]);
  return poll ? <PollOptions {...props} poll={poll} /> : null;
}

function PollOptions({ message, channelId, membersMap, poll }: Readonly<MessagePollProps & { poll: Poll }>) {
  const { t, format } = useI18n();
  const { userId } = useAuth();
  const { mutate: vote } = useVoteOnPoll();
  const strings = t.weldchat.poll;
  const chosen = chosenOptions(poll, userId);
  const voters = voterCount(poll);
  const hint = poll.multiple ? strings.chooseSeveral : strings.chooseOne;

  const voterNames = (votes: readonly string[]) => {
    const named = votes.slice(0, NAMED_VOTERS).map((id) => membersMap?.get(id) ?? strings.someone);
    const rest = votes.length - named.length;
    return rest > 0 ? format(strings.votersAndMore, { names: named.join(', '), count: rest }) : named.join(', ');
  };

  return (
    <fieldset aria-label={hint} data-testid="chat-poll" className="mt-1.5 flex w-full min-w-0 max-w-md flex-col gap-1.5 text-start">
      {poll.options.map((option) => {
        const picked = chosen.includes(option.id);
        const share = voters > 0 ? Math.round((option.votes.length / voters) * 100) : 0;
        return (
          <Button
            key={option.id}
            type="button"
            variant="outline"
            aria-pressed={picked}
            // Still being posted: the server doesn't know it yet.
            disabled={message._optimistic}
            data-testid="chat-poll-option"
            onClick={() =>
              vote(
                {
                  channelId,
                  messageId: message.id,
                  parentId: message.parentId ?? undefined,
                  optionIds: toggleOption(poll, userId, option.id),
                },
                { onError: () => toast.error(strings.voteFailed) },
              )
            }
            className={cn(
              'relative isolate h-auto min-h-11 w-full justify-start gap-2.5 overflow-hidden whitespace-normal rounded-lg px-3 py-2 text-start font-normal',
              picked && 'border-blue-600/50',
            )}
          >
            {/* The option's share, behind its text. */}
            <span
              aria-hidden="true"
              className={cn(
                'absolute inset-y-0 start-0 -z-10 transition-[inline-size] duration-300 motion-reduce:transition-none',
                picked ? 'bg-blue-600/10' : 'bg-muted',
              )}
              style={{ inlineSize: `${share}%` }}
            />
            <span
              aria-hidden="true"
              className={cn(
                'flex size-4 shrink-0 items-center justify-center border',
                poll.multiple ? 'rounded' : 'rounded-full',
                picked ? 'border-blue-600 bg-blue-600 text-white' : 'border-muted-foreground/60 bg-background',
              )}
            >
              {picked && <Check className="size-3" strokeWidth={3} />}
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-sm [overflow-wrap:anywhere]">{option.text}</span>
              {option.description && (
                <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{option.description}</span>
              )}
              {option.votes.length > 0 && (
                <span className="text-xs text-muted-foreground">{voterNames(option.votes)}</span>
              )}
            </span>
            {option.votes.length > 0 && (
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{option.votes.length}</span>
            )}
          </Button>
        );
      })}
      <span className="text-xs text-muted-foreground">
        {hint} · {plural(voters, strings.voterCountForms, getLocale())}
      </span>
    </fieldset>
  );
}
