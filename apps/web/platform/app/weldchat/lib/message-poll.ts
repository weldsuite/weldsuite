/**
 * A poll on a message (`metadata.poll`, `rust/modules/chat/src/polls.rs`): the
 * message's text is the question, the poll holds the options and who chose
 * them. The server writes both; the browser only reads them.
 */
export interface PollOption {
  id: string;
  text: string;
  description?: string;
  /** User ids. */
  votes: string[];
}

export interface MessagePoll {
  /** People may choose several options. */
  multiple: boolean;
  options: PollOption[];
}

export const MIN_POLL_OPTIONS = 2;
export const MAX_POLL_OPTIONS = 10;
export const MAX_POLL_OPTION_LENGTH = 200;

function readOption(raw: unknown): PollOption | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { id, text, description, votes } = raw as Record<string, unknown>;
  if (typeof id !== 'string' || typeof text !== 'string') return null;
  return {
    id,
    text,
    ...(typeof description === 'string' && description ? { description } : {}),
    votes: Array.isArray(votes) ? votes.filter((vote): vote is string => typeof vote === 'string') : [],
  };
}

/** The poll on a message's metadata; null when there is none or the shape is off. */
export function readMessagePoll(metadata: unknown): MessagePoll | null {
  const poll = (metadata as { poll?: { multiple?: unknown; options?: unknown } } | null | undefined)?.poll;
  if (!Array.isArray(poll?.options)) return null;
  const options = poll.options.flatMap((option) => readOption(option) ?? []);
  return options.length > 0 ? { multiple: poll.multiple === true, options } : null;
}

/** A poll as the server will store it, without votes. */
export function newPoll(poll: {
  options: ReadonlyArray<{ text: string; description?: string }>;
  multiple?: boolean;
}): MessagePoll {
  return {
    multiple: poll.multiple === true,
    options: poll.options.map((option, index) => ({ ...option, id: String(index + 1), votes: [] })),
  };
}

/** The options `userId` has chosen. */
export function chosenOptions(poll: MessagePoll, userId: string | null | undefined): string[] {
  return poll.options.filter((option) => !!userId && option.votes.includes(userId)).map((option) => option.id);
}

/** What `userId` has chosen after clicking `optionId`: clicking a chosen option takes it back. */
export function toggleOption(poll: MessagePoll, userId: string | null | undefined, optionId: string): string[] {
  const chosen = chosenOptions(poll, userId);
  if (chosen.includes(optionId)) return chosen.filter((id) => id !== optionId);
  return poll.multiple ? [...chosen, optionId] : [optionId];
}

/** The poll once `userId`'s vote is `optionIds`, as the server will store it. */
export function withVote(poll: MessagePoll, userId: string, optionIds: readonly string[]): MessagePoll {
  return {
    ...poll,
    options: poll.options.map((option) => {
      const others = option.votes.filter((vote) => vote !== userId);
      return { ...option, votes: optionIds.includes(option.id) ? [...others, userId] : others };
    }),
  };
}

/** How many people voted, whatever number of options they chose. */
export function voterCount(poll: MessagePoll): number {
  return new Set(poll.options.flatMap((option) => option.votes)).size;
}
