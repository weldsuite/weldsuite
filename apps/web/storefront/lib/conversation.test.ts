import type { AssistantReply, StorefrontProduct } from '@weldsuite/commerce-sdk';
import { describe, expect, it } from 'vitest';
import { MAX_CHARS, MAX_MESSAGES, messagesFor, type Turn } from './conversation';

const reply = (text: string, names: string[] = []): AssistantReply => ({
  reply: text,
  products: names.map((name) => ({ name, reason: '' }) as StorefrontProduct & { reason: string }),
  suggestions: [],
});
const turn = (id: number, answer: AssistantReply | null): Turn => ({ id, question: `q${id}`, answer, problem: answer ? null : 'x' });

describe('messagesFor', () => {
  it('sends the answered turns and leaves out the ones that failed', () => {
    expect(messagesFor([turn(1, reply('Yes')), turn(2, null), turn(3, reply('', ['Bowl', 'Mug']))], ' Cheaper? ')).toEqual([
      { role: 'user', text: 'q1' },
      { role: 'assistant', text: 'Yes' },
      { role: 'user', text: 'q3' },
      { role: 'assistant', text: 'Bowl, Mug' },
      { role: 'user', text: 'Cheaper?' },
    ]);
  });

  it('stays within the limits and opens with the shopper', () => {
    const turns = Array.from({ length: 9 }, (_, i) => turn(i, reply('a'.repeat(900))));
    const messages = messagesFor(turns, 'b'.repeat(900));
    expect(messages.length).toBeLessThanOrEqual(MAX_MESSAGES);
    expect(messages[0]?.role).toBe('user');
    expect(messages.at(-1)?.role).toBe('user');
    expect(messages.every((message) => message.text.length <= MAX_CHARS)).toBe(true);
  });

  it('never cuts an emoji in half', () => {
    const long = `a${'\u{1F600}'.repeat(MAX_CHARS)}`;
    const texts = messagesFor([turn(1, reply(long))], long).map((message) => message.text);
    const cut = `a${'\u{1F600}'.repeat(MAX_CHARS - 1)}`;
    expect(texts).toEqual(['q1', cut, cut]);
  });
});
