import { describe, expect, it } from 'vitest';
import { encodeVisualMarker, type WorkChangeVisual, type WorkVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { encodeQuestionMarker } from '@weldsuite/app-api-client/schemas/weldagent-questions';
import { leadOf, questionOf } from './lead';

const next = [{ label: 'Find out why', prompt: 'Find out why.' }];
const work: WorkVisual = { type: 'work', kind: 'sheet', id: 'sht_1', finding: 'Two customers wait too long', detail: 'By hours.', next };
const change: WorkChangeVisual = {
  type: 'work-change',
  changeId: 'chg_1',
  kind: 'sheet',
  id: 'sht_1',
  title: 'Tickets',
  range: 'E1:E9',
  proposal: true,
};

describe('leadOf', () => {
  it('leads with the finding of the reply that shows the work', () => {
    const reply = `${encodeVisualMarker(work)}Most are fine.${encodeVisualMarker(change)}`;
    expect(leadOf(work, reply, true)).toEqual({ headline: work.finding, detail: 'By hours.', changes: [change], next, answers: false });
  });

  it('leads with the first sentence of a reply that only talks', () => {
    const reply = 'More than half arrives **after 17:00**. Jansen pays [€ 3.200](#E3) a year. See [the plan](https://x.eu).';
    expect(leadOf(work, reply, true)).toEqual({
      headline: 'More than half arrives after 17:00.',
      detail: 'Jansen pays € 3.200 a year. See the plan.',
      changes: [],
      answers: true,
      next: [],
    });
  });

  it('keeps to the finding of older work, whatever the chat went on about', () => {
    expect(leadOf(work, 'Something else.', false).headline).toBe(work.finding);
  });

  it('cuts a long answer: all of it is in the chat', () => {
    const { detail } = leadOf(work, `Done. ${'Every customer is in it. '.repeat(40)}`, true);
    expect(detail.length).toBeLessThanOrEqual(241);
    expect(detail.endsWith('…')).toBe(true);
  });
});

describe('questionOf', () => {
  it('finds what a reply asks', () => {
    const question = { question: 'Every Monday?', options: [{ label: 'Yes' }, { label: 'No' }] };
    expect(questionOf(`Done.${encodeQuestionMarker(question)}`)).toEqual(question);
    expect(questionOf('Done.')).toBeNull();
  });
});
