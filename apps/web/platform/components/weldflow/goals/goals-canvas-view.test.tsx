import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, waitFor } from '@testing-library/react';

const put = vi.hoisted(() => vi.fn());

vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  useUser: () => ({ user: null }),
}));
vi.mock('@/hooks/use-member-avatar', () => ({ useCurrentUserAvatar: () => undefined }));
vi.mock('@/app/weldflow/contexts/project-permission-context', () => ({ useProjectPermissions: () => ({ canWrite: true }) }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: async () => ({ put }) }) }));
vi.mock('@/components/object-panel', () => ({ useObjectPanel: () => ({ open: vi.fn() }) }));
vi.mock('@/components/task-detail', () => ({ TaskDetailPanel: () => null }));
vi.mock('./goal-targets', () => ({
  GoalTargetsButton: () => null,
  GoalTargetsDialog: () => null,
  progressFromTargets: () => null,
  useGoalTargetProgress: () => new Map(),
}));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));

import { GoalsCanvasView } from './goals-canvas-view';

type GoalsData = ComponentProps<typeof GoalsCanvasView>['initialGoalsData'];

const mission = { id: 'mission-1', title: 'Mission', description: '', x: 600, y: 50, width: 320, height: 160, subGoals: ['a', 'b'] };
const goal = (id: string, x: number, y: number) => ({
  id, title: `Goal ${id}`, description: '', x, y, width: 320, height: 200, level: 0, progress: 0, status: 'on-track', subGoals: [], parentId: 'mission-1', tasks: [], owner: { name: 'Ann', avatar: '' }, dueDate: '2030-01-01',
});

function open(goals: ReturnType<typeof goal>[]) {
  const data = { mission, goals } as unknown as GoalsData;
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}><GoalsCanvasView projectId="p1" initialGoalsData={data} /></QueryClientProvider>,
  );
  const canvas = [...container.querySelectorAll<HTMLElement>('[style]')].find((el) => el.style.transform.startsWith('translate('));
  if (!canvas) throw new Error('no canvas');
  /** The pan and zoom of the canvas. */
  return { canvas, view: () => (canvas.style.transform.match(/-?[\d.]+/g) ?? []).map(Number) };
}

/** Where a canvas coordinate ends up on screen. */
const onScreen = ([x, y, zoom]: number[], at: { x: number; y: number }) => ({ x: x + at.x * zoom, y: y + at.y * zoom });

function viewport(width: number, height: number) {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, width, height));
}

beforeEach(() => put.mockResolvedValue({ data: { id: 'p1' } }));
afterEach(() => vi.restoreAllMocks());

describe('GoalsCanvasView, on opening (TASK-1082)', () => {
  it('zooms out until every card is on a phone screen', async () => {
    viewport(390, 700);
    const { view } = open([goal('a', 200, 330), goal('b', 1000, 330)]);
    await waitFor(() => expect(view()[2]).toBeLessThan(1));
    const topLeft = onScreen(view(), { x: 200, y: 50 });
    const bottomRight = onScreen(view(), { x: 1320, y: 530 });
    expect(topLeft.x).toBeGreaterThanOrEqual(0);
    expect(topLeft.y).toBeGreaterThanOrEqual(0);
    expect(bottomRight.x).toBeLessThanOrEqual(390);
    expect(bottomRight.y).toBeLessThanOrEqual(700);
  });

  it('centres cards that fit without zooming in', async () => {
    viewport(2000, 1200);
    const { view } = open([goal('a', 600, 330)]);
    await waitFor(() => expect(view()).toEqual([1000 - 760, 600 - 290, 1]));
  });

  it('also fits goals that still had to be given a place', async () => {
    viewport(390, 700);
    const { view } = open([goal('a', Number.NaN, Number.NaN), goal('b', Number.NaN, Number.NaN), goal('c', Number.NaN, Number.NaN)]);
    await waitFor(() => expect(view()[2]).toBeLessThan(1));
  });

  it('zooms on from the fitted view with Ctrl and the wheel', async () => {
    viewport(2000, 1200);
    const { canvas, view } = open([goal('a', 600, 330)]);
    await waitFor(() => expect(view()[0]).toBe(240));
    fireEvent.wheel(canvas, { ctrlKey: true, deltaY: 100 });
    expect(view()[2]).toBeCloseTo(0.8);
  });
});
