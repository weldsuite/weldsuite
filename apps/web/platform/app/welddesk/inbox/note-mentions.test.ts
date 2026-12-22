import { describe, expect, it } from 'vitest';
import { insertMention, mentionQueryAt, mentionedIn } from './note-mentions';

describe('the @ being typed', () => {
  it('is found at the start of the note and after a space or a new line', () => {
    expect(mentionQueryAt('@ja', 3)).toEqual({ start: 0, end: 3, query: 'ja' });
    expect(mentionQueryAt('ask @', 5)).toEqual({ start: 4, end: 5, query: '' });
    expect(mentionQueryAt('one\n@bo two', 7)).toEqual({ start: 4, end: 7, query: 'bo' });
  });

  it('is not an email address, a finished mention or plain text', () => {
    expect(mentionQueryAt('jane@acme', 9)).toBeNull();
    expect(mentionQueryAt('@Jane ', 6)).toBeNull();
    expect(mentionQueryAt('hello', 5)).toBeNull();
  });
});

describe('picking someone', () => {
  it('replaces what was typed with their name and keeps the rest', () => {
    expect(insertMention('ask @ja about it', { start: 4, end: 7, query: 'ja' }, 'Jane Doe')).toEqual({
      text: 'ask @Jane Doe about it',
      caret: 14,
    });
  });
});

describe('who a note notifies', () => {
  const picked = [
    { userId: 'u_jan', name: 'Jan' },
    { userId: 'u_jane', name: 'Jane' },
    { userId: 'u_dot', name: 'J. (Ops)' },
  ];

  it('is only the picked people still named in it, once each', () => {
    expect(mentionedIn('@Jane, can you look?', [...picked, picked[1]!])).toEqual(['u_jane']);
    expect(mentionedIn('@Jan and @J. (Ops)', picked)).toEqual(['u_jan', 'u_dot']);
    expect(mentionedIn('never mind', picked)).toEqual([]);
  });
});
