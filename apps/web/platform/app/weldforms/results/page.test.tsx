import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const m = vi.hoisted(() => ({
  search: {} as Record<string, unknown>,
  navigate: vi.fn(),
  push: vi.fn(),
  form: undefined as unknown,
  versions: [] as unknown[],
  summary: undefined as unknown,
  insights: undefined as unknown,
  layouts: {} as Record<string, unknown>,
  save: vi.fn(),
  useFormSummary: vi.fn(),
  useFormInsights: vi.fn(),
  list: vi.fn(),
}));

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => m.navigate,
  useSearch: () => m.search,
  useParams: () => ({ formId: 'frm_1' }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  const plural = (count: number, forms: { one: string; other: string }) => interpolate(count === 1 ? forms.one : forms.other, { count });
  return { useI18n: () => ({ t: locale, language: 'en', format: interpolate, plural }) };
});
vi.mock('@/lib/i18n/use-preferred-date-time', () => ({ usePreferredDateTime: () => ({ date: (value: string) => value.slice(0, 10) }) }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: m.push }) }));
vi.mock('@/hooks/queries/use-weldforms-queries', () => ({
  useForm: () => ({ data: m.form, isLoading: false, error: null, refetch: vi.fn() }),
  useFormVersions: () => ({ data: m.versions }),
}));
vi.mock('@/hooks/queries/use-weldforms-results-queries', () => ({
  useFormSummary: (...args: unknown[]) => {
    m.useFormSummary(...args);
    return { data: m.summary, isLoading: false, isError: false, isPlaceholderData: false, refetch: vi.fn() };
  },
  useFormInsights: (...args: unknown[]) => {
    m.useFormInsights(...args);
    return { data: m.insights, isLoading: false, isError: false, isPlaceholderData: false, refetch: vi.fn() };
  },
  useAiSummary: () => ({ data: { summary: null, stale: false, responseCount: 0 }, isLoading: false, unavailable: false }),
  useCreateAiSummary: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useUserPreferences: () => ({ data: { uiPreferences: { weldformsResultsLayouts: m.layouts } } }),
}));
vi.mock('@/hooks/queries/use-ui-preference', () => ({ useUiPreferenceMutation: () => ({ mutateAsync: m.save, isPending: false }) }));
vi.mock('../form/tab-actions', () => ({ TabActions: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock('./responses-list', () => ({
  ResponsesList: (props: unknown) => {
    m.list(props);
    return <p>the responses</p>;
  },
}));

import ResultsTabPage from './page';

const tr = en.weldformsResults.results;
const report = en.projects.analyticsReports;

const summary = (total: number) => ({
  totalResponses: total,
  averageScore: null,
  fields: [
    { blockId: 'b1', type: 'yes_no', title: 'Are you coming?', answered: total, kind: 'boolean', yes: total, no: 0 },
    { blockId: 'b2', type: 'long_text', title: 'Anything else?', answered: total, kind: 'text', latest: [{ responseId: 'fre_1', value: 'See you there', submittedAt: '2026-03-02T10:00:00Z' }] },
  ],
});
const insights = (views: number, starts: number) => ({
  views,
  starts,
  completions: starts,
  completionRate: starts ? 1 : null,
  averageDurationMs: starts ? 84_000 : null,
  byDay: [{ date: '2026-03-02', views, starts, completions: starts }],
  dropOff: [{ blockId: 'b1', title: 'Are you coming?', reached: starts, leftHere: 0, dropOffRate: 0 }],
  bySource: starts ? [{ source: 'link', starts, completions: starts }] : [],
});

const headings = () => [...document.querySelectorAll('[data-slot="card-title"]')].map((title) => title.textContent);

describe('the Results tab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.search = {};
    m.versions = [];
    m.layouts = {};
    m.form = { id: 'frm_1', createdAt: '2026-01-05T10:00:00Z', definition: { blocks: [] }, permissions: { readResponses: true } };
    m.summary = summary(3);
    m.insights = insights(9, 3);
  });

  it('is one page: the numbers, every chart and the responses, without tabs', () => {
    render(<ResultsTabPage />);
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.getByText(tr.insights.averageTime)).toBeInTheDocument();
    expect(screen.getByText('1m 24s')).toBeInTheDocument();
    expect(headings()).toEqual([tr.insights.activityTitle, tr.ai.titleForm, 'Are you coming?', 'Anything else?', tr.insights.dropOffTitle, tr.insights.sourceTitle]);
    expect(screen.getByText('See you there')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: tr.responses.title })).toHaveTextContent('the responses');
  });

  it('narrows the charts and the list to one period and version', () => {
    m.search = { range: '2026-03-01..2026-03-31', version: 'fve_1' };
    m.versions = [{ id: 'fve_1', number: 1 }, { id: 'fve_2', number: 2 }];
    render(<ResultsTabPage />);
    const period = { from: new Date(2026, 2, 1).toISOString(), to: new Date(new Date(2026, 3, 1).getTime() - 1).toISOString() };
    expect(m.useFormSummary).toHaveBeenLastCalledWith('frm_1', { ...period, versionId: 'fve_1' });
    expect(m.useFormInsights).toHaveBeenLastCalledWith('frm_1', period);
    expect(m.list).toHaveBeenLastCalledWith(expect.objectContaining({ scope: { ...period, versionId: 'fve_1' } }));
    // Views and starts are not kept per version, and say so.
    expect(screen.getAllByText(tr.allVersions, { selector: ':not(option, [data-slot="select-value"] *)' }).length).toBeGreaterThan(0);
    expect(screen.getByText(`${tr.insights.activityDescription} ${tr.insights.everyVersion}`)).toBeInTheDocument();
  });

  it('counts from the day the form was made when no period is chosen', () => {
    render(<ResultsTabPage />);
    expect(m.useFormSummary).toHaveBeenLastCalledWith('frm_1', {});
    expect(m.useFormInsights).toHaveBeenLastCalledWith('frm_1', { from: new Date(2026, 0, 5).toISOString() });
  });

  it('lets someone take a chart off the page, put it back and save', async () => {
    const user = userEvent.setup();
    m.layouts = { frm_other: { charts: [], hidden: ['ai'] } };
    m.save.mockResolvedValue(undefined);
    render(<ResultsTabPage />);
    await user.click(screen.getByRole('button', { name: report.editLayout }));
    expect(screen.getByRole('button', { name: report.saveLayout })).toBeDisabled();
    expect(screen.queryByRole('button', { name: report.addChart })).not.toBeInTheDocument();

    await user.click(document.querySelector<HTMLElement>('[data-report-chart="ai"] [aria-haspopup="menu"]')!);
    await user.click(await screen.findByRole('menuitem', { name: tr.layout.remove }));
    expect(headings()).not.toContain(tr.ai.titleForm);

    await user.click(screen.getByRole('button', { name: report.addChart }));
    await user.click(await screen.findByRole('menuitem', { name: tr.ai.titleForm }));
    expect(headings().at(-1)).toBe(tr.ai.titleForm);

    await user.click(screen.getByRole('button', { name: report.saveLayout }));
    await waitFor(() => expect(screen.getByRole('button', { name: report.editLayout })).toBeInTheDocument());
    const stored = m.save.mock.calls[0]![0];
    // The other forms' layouts are kept.
    expect(stored.frm_other).toEqual({ charts: [], hidden: ['ai'] });
    expect(stored.frm_1.hidden).toEqual([]);
    expect(stored.frm_1.charts.at(-1)).toMatchObject({ id: 'ai', w: 12 });
  });

  it('forgets the changes on cancel', async () => {
    const user = userEvent.setup();
    render(<ResultsTabPage />);
    await user.click(screen.getByRole('button', { name: report.editLayout }));
    await user.click(document.querySelector<HTMLElement>('[data-report-chart="activity"] [aria-haspopup="menu"]')!);
    await user.click(await screen.findByRole('menuitem', { name: tr.layout.remove }));
    await user.click(screen.getByRole('button', { name: report.cancel }));
    expect(headings()[0]).toBe(tr.insights.activityTitle);
    expect(m.save).not.toHaveBeenCalled();
  });

  it('lands on the responses from a link to them', () => {
    const offsetTop = vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(900);
    m.search = { tab: 'responses' };
    render(<ResultsTabPage />);
    offsetTop.mockRestore();
    expect(screen.getByRole('region', { name: tr.responses.title }).closest('.overflow-y-auto')!.scrollTop).toBe(876);
  });

  it('points to sharing while nobody has seen the form', () => {
    m.summary = summary(0);
    m.insights = insights(0, 0);
    render(<ResultsTabPage />);
    expect(screen.getByText(tr.summary.emptyTitle)).toBeInTheDocument();
    expect(headings()).toEqual([]);
    act(() => void fireEvent.click(screen.getByRole('button', { name: tr.summary.share })));
    expect(m.push).toHaveBeenCalledWith('/weldforms/frm_1/share');
  });

  it('keeps the page, with its period, when only the chosen period is empty', () => {
    m.search = { range: 'last_7_days' };
    m.summary = summary(0);
    m.insights = insights(0, 0);
    render(<ResultsTabPage />);
    expect(headings()).toEqual([tr.insights.activityTitle]);
    expect(screen.getByText(tr.insights.noData)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: new RegExp(en.analytics.ranges.last_7_days) })).toBeInTheDocument();
  });

  it('hides everything from someone who may not read the responses', () => {
    m.form = { ...(m.form as object), permissions: { readResponses: false } };
    render(<ResultsTabPage />);
    expect(screen.getByText(tr.noAccessTitle)).toBeInTheDocument();
    expect(m.useFormSummary).not.toHaveBeenCalled();
  });
});
