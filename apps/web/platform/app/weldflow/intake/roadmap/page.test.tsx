import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import { interpolate } from '@weldsuite/i18n/provider';
import type { RoadmapBucket, RoadmapItem, RoadmapResponse } from '@weldsuite/app-api-client/domains/flow-portfolio';

const mocks = vi.hoisted(() => ({ useRoadmap: vi.fn(), push: vi.fn() }));
const i18n = { language: 'en', t: en, format: interpolate, plural: () => '' };

vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => i18n }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/hooks/queries/use-flow-portfolio-queries', () => ({ useRoadmap: mocks.useRoadmap }));

import RoadmapPage from './page';

const copy = en.flowPortfolio.intake.roadmap;

const bucket = (key: string, startsOn: string, endsOn: string, percent: number | null, bookedHours = 10): RoadmapBucket => ({
  key,
  startsOn,
  endsOn,
  bookedHours,
  capacityHours: 100,
  percent,
});

const item = (overrides: Partial<RoadmapItem>): RoadmapItem => ({
  type: 'project',
  id: 'p1',
  code: null,
  name: 'Website relaunch',
  accessible: true,
  status: 'active',
  startsOn: '2026-01-10',
  endsOn: '2026-02-20',
  score: null,
  ...overrides,
});

const roadmap = (items: RoadmapItem[]): RoadmapResponse => ({
  from: '2026-01-01',
  to: '2026-06-30',
  quarters: [bucket('2026-Q1', '2026-01-01', '2026-03-31', 62.4), bucket('2026-Q2', '2026-04-01', '2026-06-30', null)],
  months: [bucket('2026-01', '2026-01-01', '2026-01-31', 85.6), bucket('2026-02', '2026-02-01', '2026-02-28', null, 0), bucket('2026-03', '2026-03-01', '2026-03-31', 130)],
  items,
});

const state = (overrides: Record<string, unknown>) => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn(), ...overrides });

beforeEach(() => {
  vi.clearAllMocks();
});

describe('RoadmapPage', () => {
  it('shows a skeleton while loading', () => {
    mocks.useRoadmap.mockReturnValue(state({ isLoading: true }));
    render(<RoadmapPage />);
    expect(screen.queryByText(copy.empty)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the error and retries', async () => {
    const refetch = vi.fn();
    mocks.useRoadmap.mockReturnValue(state({ isError: true, refetch }));
    render(<RoadmapPage />);
    expect(screen.getByRole('alert')).toHaveTextContent(en.flowPortfolio.common.loadFailed);
    await userEvent.click(screen.getByRole('button', { name: en.flowPortfolio.common.retry }));
    expect(refetch).toHaveBeenCalled();
  });

  it('shows the empty message without items', () => {
    mocks.useRoadmap.mockReturnValue(state({ data: roadmap([]) }));
    render(<RoadmapPage />);
    expect(screen.getByText(copy.empty)).toBeInTheDocument();
  });

  it('renders quarters, lanes, the booked row and month labels', () => {
    mocks.useRoadmap.mockReturnValue(
      state({
        data: roadmap([
          item({}),
          item({ type: 'request', id: 'r1', code: 'REQ-1', name: 'Approved idea', status: 'approved' }),
          item({ type: 'request', id: 'r2', code: 'REQ-2', name: 'Maybe idea', status: 'assessing' }),
          item({ id: 'p2', name: 'Other project', accessible: false }),
        ]),
      }),
    );
    render(<RoadmapPage />);
    expect(screen.getByText('2026 Q1 · 62%')).toBeInTheDocument();
    expect(screen.getByText('2026 Q2')).toBeInTheDocument();
    expect(screen.getByText('Website relaunch')).toHaveClass('text-foreground');
    expect(screen.getByText('Other project')).toHaveClass('italic');
    const lanes = screen.getAllByRole('img');
    expect(lanes).toHaveLength(4);
    expect(lanes[0]).toHaveClass('bg-primary');
    expect(lanes[1]).toHaveClass('border-primary');
    expect(lanes[2]).toHaveClass('border-orange-600');
    expect(lanes[0].getAttribute('aria-label')).toContain('Website relaunch');
    expect(screen.getByText(copy.teamBooked)).toBeInTheDocument();
    expect(screen.getByText('86%')).toBeInTheDocument();
    expect(screen.getByText('130%')).toBeInTheDocument();
    expect(screen.getByText('–')).toBeInTheDocument();
    expect(screen.getByLabelText(`2026-02: ${copy.noCapacity}`)).toBeInTheDocument();
    expect(screen.getByLabelText(interpolate(copy.loadTitle, { month: '2026-01', percent: 86 }))).toBeInTheDocument();
    expect(screen.getByText('Jan')).toBeInTheDocument();
    expect(screen.getByText('Mar')).toBeInTheDocument();
  });

  it('asks for tentative items when the switch is turned on', async () => {
    mocks.useRoadmap.mockReturnValue(state({ data: roadmap([]) }));
    render(<RoadmapPage />);
    expect(mocks.useRoadmap).toHaveBeenLastCalledWith({ tentative: false });
    await userEvent.click(screen.getByRole('switch', { name: copy.tentative }));
    expect(mocks.useRoadmap).toHaveBeenLastCalledWith({ tentative: true });
  });

  it('shows the legend and switches to the requests page from the menu', async () => {
    mocks.useRoadmap.mockReturnValue(state({ data: roadmap([]) }));
    render(<RoadmapPage />);
    for (const text of [copy.running, copy.approved, copy.ifApproved]) expect(screen.getByText(text)).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: en.projects.subNav.intake.roadmap }));
    await user.click(await screen.findByRole('menuitemradio', { name: en.projects.subNav.intake.requests }));
    expect(mocks.push).toHaveBeenCalledWith('/weldflow/intake');
    expect(within(screen.getByTestId('roadmap')).getByRole('region', { name: copy.title })).toBeInTheDocument();
  });
});
