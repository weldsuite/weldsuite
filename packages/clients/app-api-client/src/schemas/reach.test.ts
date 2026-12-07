import { describe, expect, it } from 'vitest';
import { renderReachTemplate } from './reach';

describe('renderReachTemplate', () => {
  it('fills values and falls back when a value is empty', () => {
    expect(
      renderReachTemplate('Hi {{firstName}}, from {{ senderFullName | the team }}.{{ title|}}', {
        firstName: 'Ann',
        senderFullName: '  ',
      }),
    ).toEqual({ text: 'Hi Ann, from the team.', missing: [] });
    expect(renderReachTemplate('{{sender.first-name}}', { 'sender.first-name': 'Bo' }).text).toBe('Bo');
  });

  it('leaves a variable without a value or fallback, and reports it once', () => {
    expect(renderReachTemplate('{{a}} {{a}} {{ b }}', { a: null })).toEqual({ text: '{{a}} {{a}} {{ b }}', missing: ['a', 'b'] });
  });

  it('reads a fallback up to the first }, and only a }} closes it', () => {
    expect(renderReachTemplate('{{a|x{y}}', {}).text).toBe('x{y');
    expect(renderReachTemplate('{{a|oops {{b}} end', {}).text).toBe('oops {{b end');
    expect(renderReachTemplate('{{a|b} c {{d}}', { d: 'D' }).text).toBe('{{a|b} c D');
    expect(renderReachTemplate('{{{name}}}', { name: 'X' }).text).toBe('{X}');
    expect(renderReachTemplate('{{a|b', { a: 'A' })).toEqual({ text: '{{a|b', missing: [] });
  });

  it('stays linear on many placeholders that are never closed', () => {
    const open = '{{-|'.repeat(50_000);
    expect(renderReachTemplate(open, {})).toEqual({ text: open, missing: [] });
    const pipes = '{{{{-||'.repeat(30_000);
    expect(renderReachTemplate(pipes, {})).toEqual({ text: pipes, missing: [] });
  });
});
