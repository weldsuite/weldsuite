import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';

const m = vi.hoisted(() => ({ summary: undefined as unknown, loading: false, pending: false, create: vi.fn(), chart: vi.fn() }));

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  const plural = (count: number, forms: { one: string; other: string }) => interpolate(count === 1 ? forms.one : forms.other, { count });
  return { useI18n: () => ({ t: locale, language: 'en', format: interpolate, plural }) };
});
vi.mock('@/lib/i18n/use-preferred-date-time', () => ({ usePreferredDateTime: () => ({ date: (value: string) => value.slice(0, 10) }) }));
vi.mock('@/hooks/queries/use-weldforms-results-queries', () => ({
  useAiSummary: () => ({ data: m.summary, isLoading: m.loading }),
  useCreateAiSummary: () => ({ mutate: m.create, isPending: m.pending }),
}));
// What is handed to the drawing is checked here; the drawing itself has tests of its own.
vi.mock('@/app/weldflow/analytics/_components/analytics-chart', () => ({
  AnalyticsChartView: (props: unknown) => {
    m.chart(props);
    return null;
  },
}));

import { FormAiSummaryCard } from './ai-summary';
import { QuestionCard } from './question-card';
import type { SummaryCardModel } from './summary-cards';

const { summary: ts, ai: ta } = en.weldformsResults.results;
const frame = { editing: false, menu: null };
const base = { blockId: 'b1', type: 'x', title: 'Question', answered: 4 };
const show = (card: Partial<SummaryCardModel>, ai = false) =>
  render(<QuestionCard card={{ ...base, ...card } as SummaryCardModel} title="Question" formId="frm_1" ai={ai} animated={false} frame={frame} />);

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(m, { summary: undefined, loading: false, pending: false });
});

describe('the chart of a question', () => {
  it('lists choices in the form’s order, with what people wrote themselves', () => {
    show({
      kind: 'choice',
      bars: [
        { id: 'a', label: 'Never', count: 1, percent: 25 },
        { id: 'b', label: 'Always', count: 3, percent: 75 },
      ],
      other: 1,
      otherLatest: [{ responseId: 'fre_1', value: 'Sometimes', submittedAt: '2026-03-02T10:00:00Z' }],
    });
    const text = document.body.textContent!;
    expect(text.indexOf('Never')).toBeLessThan(text.indexOf('Always'));
    expect(screen.getByText('Sometimes')).toBeInTheDocument();
    expect(screen.getByText('2026-03-02')).toBeInTheDocument();
  });

  it('rounds the average of a score, and draws how often each was given', () => {
    show({ kind: 'numeric', average: 3.456, min: 1, max: 5, bars: [{ value: 1, count: 1 }, { value: 5, count: 3 }] });
    expect(document.body).toHaveTextContent('3.46');
    expect(screen.getByRole('figure', { name: 'Question: 1: 1, 5: 3' })).toBeInTheDocument();
    const { formatTick, formatValue } = m.chart.mock.lastCall![0];
    // Answers are counted: no half ones on the axis.
    expect([formatTick(2), formatTick(2.5), formatValue(3)]).toEqual(['2', '', '3']);
  });

  it('has a dash for a score nobody gave', () => {
    show({ kind: 'numeric', average: null, min: null, max: null, bars: [] });
    expect(screen.getAllByText(en.weldformsResults.common.noValue)).toHaveLength(3);
    expect(m.chart).not.toHaveBeenCalled();
  });

  it('puts the promoters first', () => {
    show({
      kind: 'nps',
      score: 24.6,
      segments: [
        { id: 'detractors', count: 1, percent: 25 },
        { id: 'passives', count: 1, percent: 25 },
        { id: 'promoters', count: 2, percent: 50 },
      ],
      bars: [{ value: 9, count: 2 }],
    });
    const text = document.body.textContent!;
    expect(text).toContain('25');
    expect(text.indexOf(ts.nps.promoters)).toBeLessThan(text.indexOf(ts.nps.passives));
    expect(text.indexOf(ts.nps.passives)).toBeLessThan(text.indexOf(ts.nps.detractors));
  });

  it('draws yes and no as a ring', () => {
    show({ kind: 'boolean', yes: 3, no: 1, yesPercent: 75, noPercent: 25 });
    expect(screen.getByRole('figure', { name: `Question: ${ts.yes}: 3, ${ts.no}: 1` })).toBeInTheDocument();
    expect(m.chart.mock.lastCall![0].chartType).toBe('pie-donut');
  });

  it('shows a matrix as a table', () => {
    show({
      kind: 'matrix',
      columns: [{ id: 'c1', label: 'Good' }, { id: 'c2', label: 'Bad' }],
      rows: [{ id: 'r1', label: 'Food', total: 4, cells: [{ columnId: 'c1', count: 3, percent: 75, intensity: 1 }, { columnId: 'c2', count: 1, percent: 25, intensity: 0.33 }] }],
    });
    const table = screen.getByRole('table', { name: 'Question' });
    expect(within(table).getByRole('columnheader', { name: 'Good' })).toBeInTheDocument();
    const food = within(within(table).getByRole('row', { name: /Food/ }));
    expect(food.getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['3', '1']);
  });

  it('ranks choices, and says which nobody ranked', () => {
    show({ kind: 'ranking', choices: [{ id: 'a', label: 'Price', averageRank: 1.333, rank: 1 }, { id: 'b', label: 'Colour', averageRank: null, rank: null }] });
    const [first, last] = screen.getAllByRole('listitem');
    expect(first).toHaveTextContent('1.33');
    expect(last).toHaveTextContent(ts.notRanked);
  });

  it('counts files, and says when a question has no answers', () => {
    const { unmount } = show({ kind: 'files', files: 2, answered: 0 });
    expect(screen.getByText(/^2 /)).toBeInTheDocument();
    unmount();
    show({ kind: 'text', latest: [], answered: 0 });
    expect(screen.getByText(ts.noAnswers)).toBeInTheDocument();
  });
});

describe('the summary of open answers', () => {
  const user = userEvent.setup();
  const open = { kind: 'text' as const, type: 'long_text', latest: [{ responseId: 'fre_1', value: 'Loved it', submittedAt: '2026-03-02T10:00:00Z' }] };
  const SUMMARY = {
    summary: {
      overview: 'People are happy.',
      themes: [{ label: 'Food', count: 3, quotes: ['Loved it'] }],
      sentiment: { positive: 3, neutral: 1, negative: 0 },
    },
    stale: false,
    responseCount: 4,
  };

  it('takes the place of the latest answers, and gives it back', async () => {
    m.summary = SUMMARY;
    show(open, true);
    expect(screen.getByText('Loved it')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: ta.title }));
    expect(screen.getByText('People are happy.')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: ta.themes })).getByText('“Loved it”')).toBeInTheDocument();
    expect(document.body).toHaveTextContent(`${ta.positive} ${ts.counts.replace('{count}', '3').replace('{percent}', '75')}`);
    await user.click(screen.getByRole('button', { name: ts.latestAnswers }));
    expect(screen.queryByText('People are happy.')).not.toBeInTheDocument();
  });

  it('is not offered where no summaries can be made', () => {
    show(open);
    expect(screen.queryByRole('button', { name: ta.title })).not.toBeInTheDocument();
  });

  it('is made on request, for the whole form too, and says when that fails', async () => {
    m.summary = { summary: null, stale: false, responseCount: 0 };
    render(<FormAiSummaryCard formId="frm_1" title={ta.titleForm} frame={frame} />);
    expect(screen.getByText(ta.empty)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: ta.generate }));
    const [blockId, { onError }] = m.create.mock.calls[0]!;
    expect(blockId).toBeNull();
    onError();
    expect(toast.error).toHaveBeenCalledWith(ta.failed);
  });

  it('says that there are newer answers, and that it is being made', () => {
    m.summary = { ...SUMMARY, summary: { ...SUMMARY.summary, themes: [], sentiment: { positive: 0, neutral: 0, negative: 0 } }, stale: true };
    m.pending = true;
    render(<FormAiSummaryCard formId="frm_1" title={ta.titleForm} frame={frame} />);
    expect(screen.getByText(ta.staleHint.replace('{count}', '4'))).toBeInTheDocument();
    expect(screen.queryByText(ta.sentiment)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: ta.generating })).toBeDisabled();
  });
});
