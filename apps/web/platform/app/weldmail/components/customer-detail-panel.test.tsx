import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ApiError } from '@weldsuite/api-client';
import { en } from '@weldsuite/i18n/locales/en';

type Lookup = {
  data?: { data: { id: string }[] };
  isSuccess: boolean;
  isFetching: boolean;
  isLoading: boolean;
  isError: boolean;
};

const m = vi.hoisted(() => ({
  lookup: {} as unknown,
  ensure: { isError: false, error: null, variables: undefined } as Record<string, unknown>,
  mutate: vi.fn(),
  open: vi.fn(),
}));

vi.mock('@/components/objects/person/use-person-data', () => ({
  usePeopleByEmails: () => m.lookup,
  useEnsurePersonForEmail: () => ({ mutate: m.mutate, ...m.ensure }),
}));
vi.mock('@/components/object-panel', () => ({ useObjectPanel: () => ({ open: m.open, closeAll: vi.fn(), stack: [] }) }));
vi.mock('@/components/customer-detail', () => ({ CustomerDetailView: () => null }));
vi.mock('@/lib/router', () => ({ usePathname: () => '/weldmail' }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: locale }) };
});

import { CustomerDetailPanel } from './customer-detail-panel';

const settled = (ids: string[], more: Partial<Lookup> = {}): Lookup => ({
  data: { data: ids.map((id) => ({ id })) },
  isSuccess: true,
  isFetching: false,
  isLoading: false,
  isError: false,
  ...more,
});
const panel = () => <CustomerDetailPanel email="jan@acme.com" name="Jan de Vries" isOpen onClose={vi.fn()} />;

describe('CustomerDetailPanel (the sender of a mail)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.ensure = { isError: false, error: null, variables: undefined };
  });

  // An empty answer from before the server stored the person once made the panel create them, which moved them into WeldCRM.
  it('waits for the new lookup when an older one was empty', () => {
    m.lookup = settled([], { isFetching: true });
    const { rerender } = render(panel());
    expect(m.mutate).not.toHaveBeenCalled();

    m.lookup = settled(['person_1']);
    rerender(panel());
    expect(m.mutate).not.toHaveBeenCalled();
    expect(m.open).toHaveBeenCalledWith({ type: 'person', id: 'person_1' });
  });

  it('keeps an unknown sender outside WeldCRM', () => {
    m.lookup = settled([]);
    const { rerender } = render(panel());
    rerender(panel());
    expect(m.mutate).toHaveBeenCalledTimes(1);
    expect(m.mutate).toHaveBeenCalledWith({ firstName: 'Jan', lastName: 'de Vries', email: 'jan@acme.com', inCrm: false });
  });

  it('keeps waiting when the person was stored meanwhile, and says so when the create fails', () => {
    m.lookup = settled([]);
    m.ensure = { isError: true, error: new ApiError('exists', 409, {}), variables: { email: 'jan@acme.com' } };
    const { rerender } = render(panel());
    expect(screen.getByText(en.mail.customerPanel.loadingPerson)).toBeTruthy();

    m.ensure = { ...m.ensure, error: new ApiError('no', 403, {}) };
    rerender(panel());
    expect(screen.getByText(en.mail.customerPanel.couldNotLoadPerson)).toBeTruthy();
  });
});
