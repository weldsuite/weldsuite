import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';

const state = vi.hoisted(() => ({ budget: null as string | null, canSeeAmounts: true, isAdmin: true }));
vi.mock('@/hooks/queries/use-projects-queries', () => ({ useProject: () => ({ data: undefined }) }));
vi.mock('@/hooks/queries/use-project-finance-queries', () => ({
  useProjectFinance: () => ({ isLoading: false, data: { figures: { budget: state.budget }, canSeeAmounts: state.canSeeAmounts, excludedLines: 0 } }),
  useFinanceSnapshots: () => ({ data: [] }),
}));
vi.mock('@/app/weldflow/contexts/project-permission-context', () => ({ useProjectPermissions: () => ({ isAdmin: state.isAdmin }) }));
vi.mock('@/lib/router', () => ({ Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('./_components/breakdown-table', () => ({ BreakdownTable: () => null }));
vi.mock('./_components/curve-chart', () => ({ CurveChart: () => null }));
vi.mock('./_components/finance-parts', () => ({
  useFinanceEnv: () => ({ projectId: 'p1', copy: en.flowFinance, format: () => '' }),
  FinanceErrorState: () => null,
  PercentOnlyNotice: () => null,
}));

import FinanceOverviewPage from './page';

beforeEach(() => {
  state.budget = null;
  state.canSeeAmounts = true;
  state.isAdmin = true;
});

describe('Finance overview without a budget', () => {
  it('says so and links a project admin to where it is set', () => {
    render(<FinanceOverviewPage />);
    expect(screen.getByText('No budget set yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Set a budget' })).toHaveAttribute('href', '/weldflow/project/p1/settings#general');
  });

  it('offers no link to others', () => {
    state.isAdmin = false;
    render(<FinanceOverviewPage />);
    expect(screen.getByText('No budget set yet')).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('says nothing with a budget, or to someone who sees no amounts', () => {
    state.budget = '10.00';
    render(<FinanceOverviewPage />);
    state.budget = null;
    state.canSeeAmounts = false;
    render(<FinanceOverviewPage />);
    expect(screen.queryByText('No budget set yet')).toBeNull();
  });
});
