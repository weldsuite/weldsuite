/** Asking about the stock: by name or in words, what is sent, and how each finding reads. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { en } from '@weldsuite/i18n/locales/en';
import type { StashAnswer } from '@weldsuite/app-api-client/schemas/stash-assistant';

const env = vi.hoisted(() => ({ denied: new Set<string>(), ai: true, search: '', api: { ask: vi.fn(), settings: vi.fn() } }));

vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (permission: string) => !env.denied.has(permission), isLoading: false }),
}));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
  useSearchParams: () => new URLSearchParams(env.search),
}));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ stashAssistant: env.api }) }));
vi.mock('@/lib/edition', async (original) => ({
  ...(await original<object>()),
  isFeatureAvailable: (feature: string) => feature !== 'stash-assistant-ai' || env.ai,
}));
// The figures have their own tests (page.test.tsx).
vi.mock('./figures', () => ({ default: () => <p>the figures</p> }));
vi.mock('@/components/app-icon', () => ({ AppIcon: () => null }));
vi.mock('@/components/app-assistant/composer', () => ({
  AssistantComposer: ({ placeholder, onSubmit }: { placeholder: string; onSubmit: (text: string) => void }) => (
    <input aria-label={placeholder} onKeyDown={(event) => event.key === 'Enter' && onSubmit(event.currentTarget.value)} />
  ),
}));

import { renderWithProviders } from '@/app/weldbooks/banking/components/test-utils';
import { AskView } from './ask-view';
import StashAnalyticsPage from './page';

const copy = en.weldstashAssistant.analytics;
const answer = (over: Partial<StashAnswer> = {}): StashAnswer => ({
  analysis: 'stock_value', finding: 'value', params: { value: 1200, change: null }, chart: null, figures: [], rows: [], explanation: null, next: [], ...over,
});

async function ask(over: Partial<StashAnswer> = {}) {
  env.api.ask.mockResolvedValue({ data: answer(over) });
  renderWithProviders(<AskView />);
  await userEvent.setup().click(screen.getByRole('button', { name: copy.analyses.stock_value }));
  return screen.findByRole('article');
}

beforeEach(() => {
  env.denied = new Set();
  env.ai = true;
  env.search = '';
  env.api.ask.mockReset();
  env.api.settings.mockReset().mockResolvedValue({ data: { currency: 'EUR' } });
});

describe('asking', () => {
  it('asks a question by name, and offers what is worth asking next', async () => {
    await ask({ explanation: 'Mostly mugs.', next: ['late_suppliers'] });
    expect(env.api.ask).toHaveBeenCalledWith({ analysis: 'stock_value', locale: 'en' });
    const panel = within(screen.getByRole('complementary', { name: 'Questions' }));
    expect(panel.getByText(copy.analyses.stock_value)).toBeInTheDocument();
    expect(panel.getByRole('status')).toHaveTextContent('Mostly mugs.');
    expect(panel.getAllByRole('button').map((button) => button.textContent)).toEqual([copy.analyses.late_suppliers]);
  });

  it('offers every other question when none is suggested', async () => {
    await ask();
    expect(screen.queryByRole('button', { name: copy.analyses.stock_value })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.analyses.ran_out })).toBeInTheDocument();
  });

  it('asks in the person\'s own words', async () => {
    env.api.ask.mockResolvedValue({ data: answer() });
    renderWithProviders(<AskView />);
    expect(screen.getByText(copy.pickText)).toBeInTheDocument();
    await userEvent.setup().type(screen.getByRole('textbox', { name: copy.placeholder }), 'What is it worth?{Enter}');
    expect(await screen.findByRole('article')).toBeInTheDocument();
    expect(env.api.ask).toHaveBeenCalledWith({ question: 'What is it worth?', locale: 'en' });
    expect(screen.getByText('What is it worth?')).toBeInTheDocument();
  });

  it('says why there is no answer', async () => {
    env.api.ask.mockRejectedValue(new Error('No credits left'));
    renderWithProviders(<AskView />);
    await userEvent.setup().click(screen.getByRole('button', { name: copy.analyses.ran_out }));
    await waitFor(() => expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toEqual([copy.failed, 'No credits left']));
  });

  it('has only the questions by name without AI', () => {
    env.ai = false;
    renderWithProviders(<AskView />);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.analyses.ran_out })).toBeInTheDocument();
  });

  it('is closed without the permission', () => {
    env.denied = new Set(['weldstash:analytics:read']);
    renderWithProviders(<AskView />);
    expect(screen.getByText('You cannot see this')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('the answer', () => {
  it.each<[string, Partial<StashAnswer>, string, string | null]>([
    ['a value', {}, 'Your stock is worth €1,200.00', null],
    ['a value that changed', { params: { value: 1200, change: 8 } }, 'Your stock is worth €1,200.00', 'That is 8 percent compared with before.'],
    ['a speed', { finding: 'speed', params: { perHour: 40 } }, 'You pick 40 pieces an hour', null],
    ['a speed that changed', { finding: 'speed', params: { perHour: 40, change: 5 } }, 'You pick 40 pieces an hour', 'That is 5 percent compared with before.'],
    ['one product that stands still', { finding: 'stands', params: { count: 1, value: 80 } }, '1 product stands still, worth €80.00', null],
    ['counts that differ', { finding: 'differences', params: { count: 3, value: 80 } }, '3 counts differed, worth €80.00', null],
    ['a late supplier', { finding: 'late', params: { supplier: 'Noord', promised: 5, actual: 7 } }, 'Noord is the latest supplier', 'It promises 5 days and takes 7.'],
    ['a late supplier without days', { finding: 'late', params: { supplier: 'Noord' } }, 'Noord is the latest supplier', null],
    ['running out by a supplier', { finding: 'late_supplier', params: { product: 'Mug', times: 3, supplier: 'Noord', promised: 5, actual: 7 } }, 'Mug ran out 3 times because Noord delivers late', 'Noord promises 5 days and takes 7.'],
    ['running out by a supplier without days', { finding: 'late_supplier', params: { product: 'Mug', times: 3, supplier: 'Noord' } }, 'Mug ran out 3 times because Noord delivers late', null],
    ['nothing out of the ordinary', { finding: 'never', params: {} }, 'Nothing ran out', null],
    ['nothing at all', { finding: 'none', params: {} }, 'There is nothing to show yet', null],
  ])('reads as a sentence: %s', async (_name, over, title, sub) => {
    const article = within(await ask(over));
    const heading = article.getByRole('heading', { level: 1 });
    expect(heading).toHaveTextContent(title);
    expect(heading.nextElementSibling?.textContent ?? null).toBe(sub);
  });

  it('lists the rows in the columns of the question, in the currency of the answer', async () => {
    const article = within(
      await ask({
        analysis: 'standing_still', finding: 'stands', params: { count: 1, value: 80 },
        chart: { kind: 'bar', unit: 'money', currency: 'GBP', points: [{ label: 'Vase', value: 80 }] },
        figures: [{ code: 'value', value: 80, unit: 'money' }, { code: 'products', value: 4, unit: 'pieces' }, { code: 'units', value: null, unit: 'pieces' }, { code: 'unheard_of', value: 1, unit: 'pieces' }],
        rows: [{ id: 'r1', name: 'Vase', detail: 'not_ordered', values: [12, 80, '2026-01-05'] }, { id: 'r2', name: 'Lamp', detail: 'Blue', values: [3] }],
      }),
    );
    expect(article.getByRole('row', { name: /^Vase/ })).toHaveTextContent('VaseNobody ordered it12£80.00January 5');
    expect(article.getByRole('row', { name: /^Lamp/ })).toHaveTextContent('LampBlue3——');
    expect(article.getAllByRole('columnheader').map((header) => header.textContent)).toEqual(expect.arrayContaining(['Name', 'Pieces', 'Value', 'Last picked']));
    const chart = within(article.getByRole('region', { name: 'Amount' }));
    expect(chart.getByText('£80.00')).toBeInTheDocument();
    expect(article.getByText('Products')).toBeInTheDocument();
  });

  it('draws days over time', async () => {
    const article = within(
      await ask({
        analysis: 'picking_speed', finding: 'speed', params: { perHour: 40 },
        chart: { kind: 'bar', unit: 'pieces', currency: null, points: [{ label: '2026-12-01', value: 30 }, { label: '2026-12-02', value: 40 }] },
      }),
    );
    expect(article.getByRole('region', { name: 'Over time' })).toHaveTextContent('Dec 2');
  });
});

describe('the analytics address', () => {
  it('opens on the questions, with a way to the figures', () => {
    renderWithProviders(<StashAnalyticsPage />);
    expect(screen.getByText(copy.pickText)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'The figures' })).toHaveAttribute('href', '/weldstash/analytics?view=figures');
  });

  it('shows the figures on their own address, with a way back', () => {
    env.search = 'view=figures';
    renderWithProviders(<StashAnalyticsPage />);
    expect(screen.getByText('the figures')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Questions' })).toHaveAttribute('href', '/weldstash/analytics');
  });
});
