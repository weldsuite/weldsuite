import { describe, expect, it } from 'vitest';
import { askAssistantSchema, assistantModeSchema, readAnswerSchema } from './app-assistant';

describe('assistantModeSchema', () => {
  it('knows doing it and asking first, and nothing else', () => {
    expect(assistantModeSchema.options).toEqual(['auto', 'ask']);
    expect(assistantModeSchema.safeParse('off').success).toBe(false);
  });
});

describe('askAssistantSchema', () => {
  it('takes a question in words, without the space around it', () => {
    expect(askAssistantSchema.parse({ question: '  What ran out?  ', locale: 'en' })).toEqual({ question: 'What ran out?', locale: 'en' });
  });

  it('takes an analysis by name, without a question', () => {
    expect(askAssistantSchema.parse({ analysis: 'ran_out', productId: 'prod_1' })).toEqual({ analysis: 'ran_out', productId: 'prod_1' });
  });

  it('refuses neither, and says what is missing', () => {
    const result = askAssistantSchema.safeParse({ locale: 'en' });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message)).toEqual(['Ask a question or name an analysis']);
  });

  it.each([
    ['only spaces', { question: '   ' }],
    ['a question over 500 characters', { question: 'a'.repeat(501) }],
    ['an analysis over 40 characters', { analysis: 'a'.repeat(41) }],
    ['a product id over 30 characters', { analysis: 'ran_out', productId: 'p'.repeat(31) }],
  ])('refuses %s', (_name, input) => {
    expect(askAssistantSchema.safeParse(input).success).toBe(false);
  });
});

describe('readAnswerSchema', () => {
  it('takes the words, without the space around them', () => {
    expect(readAnswerSchema.parse({ text: ' two are broken ' })).toEqual({ text: 'two are broken' });
  });

  it.each([
    ['no words', {}],
    ['only spaces', { text: ' \n ' }],
    ['over 500 characters', { text: 'a'.repeat(501) }],
    ['a locale that is none', { text: 'yes', locale: 'x'.repeat(11) }],
  ])('refuses %s', (_name, input) => {
    expect(readAnswerSchema.safeParse(input).success).toBe(false);
  });
});
