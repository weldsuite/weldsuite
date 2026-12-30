/** What the shopper and the shop's assistant said, on `/ask`. */

import type { AssistantMessage, AssistantReply } from '@weldsuite/commerce-sdk';

export interface Turn {
  id: number;
  question: string;
  /** Null while the answer is awaited, or when it failed (`problem`). */
  answer: AssistantReply | null;
  problem: string | null;
}

/** The API's limits. */
export const MAX_MESSAGES = 12;
export const MAX_CHARS = 500;

/** The first `MAX_CHARS` characters, counted as the API counts them: an emoji is never cut in half. */
function cut(text: string): string {
  return Array.from(text).slice(0, MAX_CHARS).join('').trim();
}

/** The answer in words, as the model reads it back: the reply, or the products it named. */
function said(answer: AssistantReply): string {
  return cut(answer.reply || answer.products.map((product) => product.name).join(', '));
}

/** The messages to send with `question`: the last turns that were answered, then the question. */
export function messagesFor(turns: readonly Turn[], question: string): AssistantMessage[] {
  const messages: AssistantMessage[] = [];
  for (const turn of turns) {
    const answer = turn.answer ? said(turn.answer) : '';
    if (!answer) continue;
    messages.push({ role: 'user', text: turn.question }, { role: 'assistant', text: answer });
  }
  messages.push({ role: 'user', text: cut(question.trim()) });
  // Whole turns go first, so the conversation always opens with the shopper.
  const spare = messages.length - MAX_MESSAGES;
  return spare > 0 ? messages.slice(spare + (spare % 2)) : messages;
}
