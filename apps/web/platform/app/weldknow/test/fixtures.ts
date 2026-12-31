/** Questions, answers and a quiet day for the tests of the assistant's screens. */
import type { KnowAnswer, KnowEdit, KnowQuestion, KnowToday } from '@weldsuite/app-api-client/schemas/know-assistant';

export const edit = (over: Partial<KnowEdit> = {}): KnowEdit => ({
  pageId: 'p1', title: 'Prices', icon: null, updatedAt: '2026-12-01T09:00:00Z', editedBy: 'u2', before: 'A visit costs 45 euros', after: 'A visit costs 50 euros', canWrite: true, ...over,
});

export const question = (over: Partial<KnowQuestion> = {}): KnowQuestion => ({
  id: 'q1', status: 'open', kind: 'change', text: 'Does a visit cost 50 euros now?', area: 'customers',
  sources: [{ app: 'weldmeet', title: 'Monday meeting', at: '2026-12-28T09:00:00Z', url: null, quote: 'We go to 50' }],
  edits: [edit()], page: null, askedBy: null, userId: 'u1', at: '2026-12-29T09:00:00Z', outcome: null, ...over,
});

export const newPage = { title: 'Oiling oak', spaceId: 'ks1', spaceName: 'Workshop', body: 'Twice, a day apart.' };

export const quiet: KnowToday = {
  answers: { answered: 0, unanswered: 0, pages: 0 }, questions: [], told: [], check: null, done: [], empty: false, lookDue: false,
};

export const answer = (over: Partial<KnowAnswer> = {}): KnowAnswer => ({
  telling: false, answered: true, pagesOnly: false,
  parts: [{ text: 'A visit costs 50 euros.', sources: [0] }],
  sources: [{ pageId: 'p1', title: 'Prices', icon: null, spaceId: 'ks1', spaceName: 'Office', keeper: 'u2', updatedAt: '2026-12-01T09:00:00Z', passage: 'A visit costs 50 euros' }],
  next: null, people: [], ...over,
});
