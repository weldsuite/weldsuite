import { describe, expect, it } from 'vitest';
import { answerKnowQuestionSchema, isKnowQuestion, updateKnowAssistantSettingsSchema, type KnowQuestion } from '../schemas/know-assistant';
import { createKnowAssistantApi } from './know-assistant';
import { RESPONSE, recordingApi, type DomainCase } from './recording-api.test-helper';

const base = '/knowledge/assistant';
/** An id with characters that mean something in a path. */
const ID = 'check:page/1';
const ID_PATH = 'check%3Apage%2F1';

const CASES: DomainCase<ReturnType<typeof createKnowAssistantApi>>[] = [
  { name: 'today', call: (c) => c.today(), expected: { method: 'GET', path: `${base}/today` } },
  { name: 'look', call: (c) => c.look('nl'), expected: { method: 'POST', path: `${base}/look`, body: { locale: 'nl' } } },
  {
    name: 'readIn',
    call: (c) => c.readIn({ sources: ['projects', 'mail'], locale: 'en' }),
    expected: { method: 'POST', path: `${base}/read-in`, body: { sources: ['projects', 'mail'], locale: 'en' } },
  },
  { name: 'settings', call: (c) => c.settings(), expected: { method: 'GET', path: `${base}/settings` } },
  {
    name: 'updateSettings',
    call: (c) => c.updateSettings({ fallbackDays: 2 }),
    expected: { method: 'PATCH', path: `${base}/settings`, body: { fallbackDays: 2 } },
  },
  { name: 'questions', call: (c) => c.questions(), expected: { method: 'GET', path: `${base}/questions` } },
  { name: 'question', call: (c) => c.question(ID), expected: { method: 'GET', path: `${base}/questions/${ID_PATH}` } },
  {
    name: 'askColleague',
    call: (c) => c.askColleague({ question: 'Who?', to: 'user_2' }),
    expected: { method: 'POST', path: `${base}/questions`, body: { question: 'Who?', to: 'user_2' } },
  },
  {
    name: 'answer',
    call: (c) => c.answer(ID, { how: 'yes', pages: ['p1'] }),
    expected: { method: 'POST', path: `${base}/questions/${ID_PATH}/answer`, body: { how: 'yes', pages: ['p1'] } },
  },
  { name: 'tell', call: (c) => c.tell({ text: 'We close at 5' }), expected: { method: 'POST', path: `${base}/tell`, body: { text: 'We close at 5' } } },
  { name: 'ask', call: (c) => c.ask({ question: 'When?' }), expected: { method: 'POST', path: `${base}/ask`, body: { question: 'When?' } } },
  { name: 'search', call: (c) => c.search('oak & ash'), expected: { method: 'GET', path: `${base}/search?q=oak+%26+ash` } },
  { name: 'done from the newest', call: (c) => c.done(), expected: { method: 'GET', path: `${base}/done` } },
  { name: 'done before a row', call: (c) => c.done({ before: 'd1', limit: 20 }), expected: { method: 'GET', path: `${base}/done?before=d1&limit=20` } },
  { name: 'undo', call: (c) => c.undo(ID), expected: { method: 'POST', path: `${base}/done/${ID_PATH}/undo`, body: {} } },
  { name: 'check', call: (c) => c.check(ID), expected: { method: 'POST', path: `${base}/pages/${ID_PATH}/check`, body: {} } },
  { name: 'uncheck', call: (c) => c.uncheck(ID), expected: { method: 'DELETE', path: `${base}/pages/${ID_PATH}/check` } },
];

describe('createKnowAssistantApi', () => {
  it.each(CASES)('$name', async ({ call, expected }) => {
    const { api, calls } = recordingApi();
    expect(await call(createKnowAssistantApi(api))).toBe(RESPONSE);
    expect(calls).toEqual([expected]);
  });
});

describe('schemas', () => {
  it('takes the answers there are, and no words that say nothing', () => {
    expect(answerKnowQuestionSchema.safeParse({ how: 'a' }).success).toBe(true);
    expect(answerKnowQuestionSchema.safeParse({ how: 'maybe' }).success).toBe(false);
    expect(answerKnowQuestionSchema.safeParse({ how: 'words', text: '   ' }).success).toBe(false);
  });

  it('changes one setting without the others', () => {
    expect(updateKnowAssistantSettingsSchema.safeParse({ tasks: { changePages: 'auto' } }).success).toBe(true);
    expect(updateKnowAssistantSettingsSchema.safeParse({ tasks: { cook: 'auto' } }).success).toBe(false);
    expect(updateKnowAssistantSettingsSchema.safeParse({ fallbackDays: 31 }).success).toBe(false);
  });

  it('tells a page to read first from an answer that is saved', () => {
    expect(isKnowQuestion({ id: 'q', status: 'answered', doneIds: [], pageId: null })).toBe(false);
    expect(isKnowQuestion({ id: 'q', kind: 'gap' } as KnowQuestion)).toBe(true);
  });
});
