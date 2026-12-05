import { Engine, Sheet, Workbook, applyOp } from '@weldsuite/sheets-engine';
import type { PollAnswer, ShowPoll, ShowResults } from '@weldsuite/app-api-client/schemas/presentations';
import { pollRows } from '@weldsuite/slides-renderer';

export const SUMMARY_SHEET = 'summary';
export const RESPONSES_SHEET = 'responses';

export interface ExportTexts {
  sheetSummary: string;
  sheetResponses: string;
  colSlide: string;
  colQuestion: string;
  colKind: string;
  colResponses: string;
  colAverage: string;
  colOption: string;
  colCount: string;
  colName: string;
  colAnswer: string;
  colTime: string;
  anonymous: string;
  kinds: Record<ShowPoll['kind'], string>;
}

type Cell = string | number | null;

/** Text that a spreadsheet would run as a formula gets a quote in front (answers and names come from the audience). */
export function safeText(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

/** An answer as readable text, with option ids turned into their labels. */
export function answerText(poll: ShowPoll | undefined, answer: PollAnswer): string {
  const label = (id: string) => poll?.options.find((o) => o.id === id)?.label ?? id;
  if ('option' in answer) return label(answer.option);
  if ('options' in answer) return answer.options.map(label).join('; ');
  if ('score' in answer) return String(answer.score);
  return answer.ranking.map(label).join(' > ');
}

/** The rows of the two tabs, header first; pure, so it is easy to test. */
export function resultRows(data: ShowResults, texts: ExportTexts, slideNumber: (slideId: string) => number | null): { summary: Cell[][]; responses: Cell[][] } {
  const polls = new Map(data.show.polls.map((p) => [p.id, p]));
  const summary: Cell[][] = [[texts.colSlide, texts.colQuestion, texts.colKind, texts.colResponses, texts.colAverage, texts.colOption, texts.colCount]];
  for (const poll of data.show.polls) {
    const result = data.results.find((r) => r.pollId === poll.id);
    const rows = pollRows({ kind: poll.kind, options: poll.options, counts: result?.counts ?? {}, responses: result?.responses ?? 0, scale: poll.scale });
    for (const row of rows) {
      summary.push([slideNumber(poll.slideId), safeText(poll.question), texts.kinds[poll.kind], result?.responses ?? 0, result?.average ?? null, safeText(row.label), row.value]);
    }
    if (rows.length === 0) summary.push([slideNumber(poll.slideId), safeText(poll.question), texts.kinds[poll.kind], result?.responses ?? 0, result?.average ?? null, null, null]);
  }
  const responses: Cell[][] = [[texts.colSlide, texts.colQuestion, texts.colName, texts.colAnswer, texts.colTime]];
  for (const r of data.responses) {
    const poll = polls.get(r.pollId);
    responses.push([slideNumber(r.slideId), safeText(poll?.question ?? ''), safeText(r.displayName ?? texts.anonymous), safeText(answerText(poll, r.answer)), r.updatedAt]);
  }
  return { summary, responses };
}

function fill(engine: Engine, sheetId: string, rows: Cell[][]): void {
  const cells: [number, number, { v: string | number }][] = [];
  rows.forEach((row, r) =>
    row.forEach((value, c) => {
      if (value !== null && value !== '') cells.push([r, c, { v: value }]);
    }),
  );
  if (cells.length > 0) applyOp(engine, { type: 'setCells', sheetId, cells });
}

/** The results as a workbook: a summary tab and every response, for .xlsx and .csv. */
export function buildResultsWorkbook(data: ShowResults, texts: ExportTexts, slideNumber: (slideId: string) => number | null): Engine {
  const wb = new Workbook();
  wb.sheets.push(new Sheet(SUMMARY_SHEET, texts.sheetSummary));
  wb.sheets.push(new Sheet(RESPONSES_SHEET, texts.sheetResponses));
  const engine = new Engine(wb);
  const { summary, responses } = resultRows(data, texts, slideNumber);
  fill(engine, SUMMARY_SHEET, summary);
  fill(engine, RESPONSES_SHEET, responses);
  return engine;
}
