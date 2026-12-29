import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';

const env = vi.hoisted(() => ({
  available: true,
  canBank: true,
  summary: undefined as unknown,
  failed: false,
  mine: 0,
  done: { items: [] as unknown[], total: 0 },
  dashboard: undefined as unknown,
}));

vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => env.canBank }));
vi.mock('@/components/edition-unavailable-page', () => ({ EditionUnavailablePage: () => <p>unavailable</p> }));
vi.mock('@/components/object-panel', () => ({ useObjectPanelUrlSync: vi.fn() }));
vi.mock('./settings-link', () => ({ AssistantSettingsLink: () => null }));
vi.mock('./done/page', () => ({ DoneRow: ({ item }: { item: { id: string } }) => <li>{item.id}</li> }));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { firstName: 'Sam' } }) }));
vi.mock('@/lib/edition', async (original) => ({ ...(await original<object>()), isFeatureAvailable: () => true }));
vi.mock('@/lib/weldbooks/use-weldbooks-format', () => ({ useWeldbooksFormat: () => ({ formatMoney: (a: unknown) => `€${a}`, formatDate: String }) }));
vi.mock('@/hooks/queries/use-accounting-queries', () => ({ useAccountingDashboard: () => ({ data: env.dashboard }) }));
vi.mock('@/hooks/queries/use-weldbooks-todo-queries', () => ({
  useTodoSummary: () => ({ data: env.summary, isError: env.failed, refetch: vi.fn() }),
}));
vi.mock('@/hooks/queries/use-weldbooks-assistant-queries', () => ({
  isBooksAssistantAvailable: () => env.available,
  useAssistantQuestions: () => ({ data: env.canBank ? { mine: env.mine } : undefined, isError: false }),
  useDoneForYou: () => ({ data: env.done, isError: false }),
}));

import { renderWithProviders } from '../banking/components/test-utils';
import WeldbooksTodayPage, { greetingFor } from './page';

describe('Today', () => {
  beforeEach(() => {
    Object.assign(env, { available: true, canBank: true, failed: false, mine: 0, dashboard: undefined, done: { items: [], total: 0 } });
    env.summary = { total: 0, currency: 'EUR', kinds: {} };
  });

  it('lists what waits for a yes, and counts bank lines as questions only', () => {
    env.mine = 3;
    env.summary = {
      total: 9,
      currency: 'EUR',
      kinds: {
        vat_return: { count: 1, amount: null },
        bills_due: { count: 2, amount: '350.00', currency: 'EUR' },
        bank_lines: { count: 6, amount: null },
        missing_receipts: { count: 4, amount: null },
      },
    };
    renderWithProviders(<WeldbooksTodayPage />);
    expect(screen.getByText('6 things need you.')).toBeInTheDocument();
    expect(screen.getByText('3 questions about payments')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Answer' })).toHaveAttribute('href', '/weldbooks/today/questions');
    expect(screen.getByRole('link', { name: 'Open: Bills to pay' })).toHaveAttribute('href', '/weldbooks/bills?show=due');
    expect(screen.getByText('€350.00')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open: VAT return to file' })).toBeInTheDocument();
  });

  it('says nothing is waiting, and what was done meanwhile', () => {
    env.done = { items: [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }], total: 12 };
    env.dashboard = { data: { cashBalance: '1200', receivables: { outstanding: '300' }, payables: { outstanding: '0' } } };
    renderWithProviders(<WeldbooksTodayPage />);
    expect(screen.getByText('Nothing needs you right now.')).toBeInTheDocument();
    expect(screen.getByText('You have €1200 in the bank. Customers still owe you €300 and you still have €0 to pay.')).toBeInTheDocument();
    expect(screen.getByText('12 payments booked without asking you')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByRole('link', { name: 'See all' })).toHaveAttribute('href', '/weldbooks/today/done');
  });

  it('shows no bank work to who may not see the bank', () => {
    env.canBank = false;
    renderWithProviders(<WeldbooksTodayPage />);
    expect(screen.getByText('Nothing needs you right now.')).toBeInTheDocument();
    expect(screen.queryByText('Done for you')).not.toBeInTheDocument();
  });

  it('offers to try again when the list could not be loaded', () => {
    env.summary = undefined;
    env.failed = true;
    renderWithProviders(<WeldbooksTodayPage />);
    expect(screen.getByText('Today could not be loaded.')).toBeInTheDocument();
  });

  it('greets by the time of day', () => {
    const copy = en.weldbooksAssistant.today.greeting;
    expect([8, 12, 17, 18].map((hour) => greetingFor(hour, copy))).toEqual([copy.morning, copy.afternoon, copy.afternoon, copy.evening]);
  });
});
