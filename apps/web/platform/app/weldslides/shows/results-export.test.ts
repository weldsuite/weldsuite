import { describe, expect, it } from 'vitest';
import type { ShowResults } from '@weldsuite/app-api-client/schemas/presentations';
import { answerText, buildResultsWorkbook, resultRows, RESPONSES_SHEET, safeText, SUMMARY_SHEET, type ExportTexts } from './results-export';

const texts: ExportTexts = {
  sheetSummary: 'Summary',
  sheetResponses: 'Responses',
  colSlide: 'Slide',
  colQuestion: 'Question',
  colKind: 'Type',
  colResponses: 'Responses',
  colAverage: 'Average',
  colOption: 'Option',
  colCount: 'Count',
  colName: 'Name',
  colAnswer: 'Answer',
  colTime: 'Answered at',
  anonymous: 'Anonymous',
  kinds: { single: 'Single', multiple: 'Multiple', rating: 'Rating', ranking: 'Ranking' },
};

const data: ShowResults = {
  show: {
    id: 'show_1',
    presentationId: 'p_1',
    kind: 'audience',
    status: 'ended',
    joinCode: null,
    joinUrl: null,
    position: null,
    polls: [
      { id: 'poll_a', slideId: 's2', question: 'Pick one', kind: 'single', options: [{ id: 'x', label: 'Yes' }, { id: 'y', label: 'No' }], names: 'optional', results: 'live' },
      { id: 'poll_b', slideId: 's3', question: 'Rate it', kind: 'rating', options: [], scale: { min: 1, max: 3 }, names: 'off', results: 'live' },
    ],
    pollStates: [],
    peakAudience: 2,
    startedById: null,
    startedAt: '2026-12-04T10:00:00Z',
    endedAt: '2026-12-04T11:00:00Z',
  },
  results: [
    { pollId: 'poll_a', slideId: 's2', responses: 3, counts: { x: 2, y: 1 } },
    { pollId: 'poll_b', slideId: 's3', responses: 1, counts: { '3': 1 }, average: 3 },
  ],
  responses: [
    { pollId: 'poll_a', slideId: 's2', displayName: '=HYPERLINK("x")', answer: { option: 'x' }, createdAt: '2026-12-04T10:05:00Z', updatedAt: '2026-12-04T10:05:00Z' },
    { pollId: 'poll_b', slideId: 's3', displayName: null, answer: { score: 3 }, createdAt: '2026-12-04T10:06:00Z', updatedAt: '2026-12-04T10:06:00Z' },
  ],
};

const slideNumber = (id: string) => ({ s2: 2, s3: 3 })[id as 's2' | 's3'] ?? null;

describe('results export', () => {
  it('quotes text a spreadsheet would run as a formula', () => {
    expect(safeText('=1+1')).toBe("'=1+1");
    expect(safeText('@sum')).toBe("'@sum");
    expect(safeText('plain')).toBe('plain');
  });

  it('writes answers with labels', () => {
    const poll = data.show.polls[0]!;
    expect(answerText(poll, { option: 'y' })).toBe('No');
    expect(answerText(poll, { options: ['x', 'y'] })).toBe('Yes; No');
    expect(answerText(poll, { ranking: ['y', 'x'] })).toBe('No > Yes');
    expect(answerText(poll, { score: 4 })).toBe('4');
    expect(answerText(undefined, { option: 'z' })).toBe('z');
  });

  it('lists a row per option and per rating score, and a row per response', () => {
    const { summary, responses } = resultRows(data, texts, slideNumber);
    expect(summary[0]).toEqual(['Slide', 'Question', 'Type', 'Responses', 'Average', 'Option', 'Count']);
    expect(summary.slice(1, 3)).toEqual([
      [2, 'Pick one', 'Single', 3, null, 'Yes', 2],
      [2, 'Pick one', 'Single', 3, null, 'No', 1],
    ]);
    expect(summary.filter((r) => r[1] === 'Rate it')).toHaveLength(3);
    expect(summary.find((r) => r[1] === 'Rate it' && r[5] === '3')).toEqual([3, 'Rate it', 'Rating', 1, 3, '3', 1]);
    expect(responses).toHaveLength(3);
    expect(responses[1]![2]).toBe("'=HYPERLINK(\"x\")");
    expect(responses[2]![2]).toBe('Anonymous');
  });

  it('builds a workbook with both tabs', () => {
    const engine = buildResultsWorkbook(data, texts, slideNumber);
    expect(engine.workbook.getSheet(SUMMARY_SHEET)?.name).toBe('Summary');
    expect(engine.workbook.getSheet(RESPONSES_SHEET)?.name).toBe('Responses');
    expect(engine.getValue(RESPONSES_SHEET, 0, 0)).toBe('Slide');
    expect(engine.getValue(SUMMARY_SHEET, 1, 5)).toBe('Yes');
  });
});
