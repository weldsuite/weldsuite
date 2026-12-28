import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { toastError, dnd } = vi.hoisted(() => ({
  toastError: vi.fn(),
  dnd: { onDragEnd: undefined as ((event: unknown) => void) | undefined },
}));

vi.mock('sonner', () => ({ toast: { error: toastError, success: vi.fn() } }));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: vi.fn() }) }));
vi.mock('@/hooks/queries/use-pipelines-queries', () => ({
  useCreatePipelineStage: () => ({ mutateAsync: () => Promise.reject(new Error('offline')) }),
  useUpdatePipelineStage: () => ({}),
  useDeletePipelineStage: () => ({}),
}));
vi.mock('@/hooks/queries/use-opportunities-queries', () => ({
  useUpdateOpportunity: () => ({}),
  useDeleteOpportunity: () => ({}),
}));
vi.mock('@/components/object-panel', () => ({
  useObjectPanel: () => ({ open: vi.fn() }),
  useObjectPanelNavigationSource: () => {},
}));
vi.mock('@/components/entity-list', () => ({ FilterPills: () => null }));
vi.mock('./use-time-in-stage', () => ({ useTimeInStage: () => new Map() }));
vi.mock('./edit-deal-modal', () => ({ EditDealModal: () => null }));
vi.mock('./deal-card', () => ({ DealCard: ({ title }: { title: string }) => <p>{title}</p> }));
vi.mock('./stage-header', () => ({
  StageHeader: ({ stage, onAddDeal, onHideStage }: { stage: { id: string; name: string }; onAddDeal: (id: string, name: string) => void; onHideStage: (id: string) => void }) => (
    <>
      <button type="button" onClick={() => onAddDeal(stage.id, stage.name)}>{stage.name}</button>
      <button type="button" onClick={() => onHideStage(stage.id)}>{`hide ${stage.name}`}</button>
    </>
  ),
}));
vi.mock('./droppable-stage', () => ({
  useDroppableContext: () => ({ isOver: false }),
  DroppableStage: ({ children, id }: { children: ReactNode; id: string }) => (
    <section data-testid={`stage-${id}`}>{children}</section>
  ),
}));
vi.mock('./add-stage-modal', () => ({
  AddStagePopover: ({ onAddStage }: { onAddStage: (name: string, color: string) => void }) => (
    <button type="button" onClick={() => onAddStage('Lost', 'bg-red-500')}>add stage</button>
  ),
}));
vi.mock('./deal-details-modal', () => ({
  DealDetailsModal: ({ open, onSubmit }: { open: boolean; onSubmit: (d: object) => Promise<void> }) =>
    open ? (
      <button type="button" onClick={() => void onSubmit({ name: 'Big deal' }).catch(() => {})}>submit deal</button>
    ) : null,
}));
vi.mock('@dnd-kit/core', async (original) => ({
  ...(await original<typeof import('@dnd-kit/core')>()),
  DndContext: ({ children, onDragEnd }: { children: ReactNode; onDragEnd: (event: unknown) => void }) => {
    dnd.onDragEnd = onDragEnd;
    return children;
  },
  DragOverlay: () => null,
}));

import { PipelineKanban } from './pipeline-kanban';

beforeAll(() => {
  class RO {
    observe() { /* no-op */ }
    unobserve() { /* no-op */ }
    disconnect() { /* no-op */ }
  }
  (globalThis as unknown as { ResizeObserver: typeof RO }).ResizeObserver = RO;
});
beforeEach(() => toastError.mockReset());

const stages = [{ id: 's1', name: 'New' }, { id: 's2', name: 'Won' }];
const deals = [{ id: 'd1', title: 'Acme deal', value: 10, stage: 's1' }];

describe('PipelineKanban when saving fails', () => {
  it('puts a moved deal back in its column and says so', async () => {
    let fail: (error: Error) => void = () => {};
    const onDealMove = vi.fn(() => new Promise<void>((_resolve, reject) => { fail = reject; }));
    render(<PipelineKanban initialDeals={deals} initialStages={stages} onDealMove={onDealMove} />);
    const column = () => screen.getByText('Acme deal').closest('section');
    expect(column()).toHaveAttribute('data-testid', 'stage-s1');

    act(() => dnd.onDragEnd?.({ active: { id: 'd1' }, over: { id: 'stage-s2' } }));
    expect(column()).toHaveAttribute('data-testid', 'stage-s2');

    await act(async () => fail(new Error('offline')));
    expect(column()).toHaveAttribute('data-testid', 'stage-s1');
    expect(toastError).toHaveBeenCalledWith('sweep.weldcrm.serverPipelineKanban.failedToMoveDeal');
  });

  it('says when a setting of the board was not saved', async () => {
    render(<PipelineKanban pipelineId="pl_1" initialDeals={deals} initialStages={stages} />);
    await userEvent.click(screen.getByText('hide Won'));
    expect(toastError).toHaveBeenCalledWith('sweep.weldcrm.pipelineKanban.saveSettingsFailed');
    expect(screen.queryByText('hide Won')).not.toBeInTheDocument();
  });

  it('takes a new stage away again and says so', async () => {
    render(<PipelineKanban initialDeals={deals} initialStages={stages} />);
    await userEvent.click(screen.getByText('add stage'));
    expect(toastError).toHaveBeenCalledWith('sweep.weldcrm.pipelineKanban.addStageFailed');
    expect(screen.queryByText('Lost')).not.toBeInTheDocument();
  });

  it('keeps the new-deal form open until the deal is saved', async () => {
    const onDealCreate = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
    render(<PipelineKanban initialDeals={deals} initialStages={stages} onDealCreate={onDealCreate} />);
    await userEvent.click(screen.getByText('New'));
    await userEvent.click(await screen.findByText('submit deal'));
    expect(toastError).toHaveBeenCalledWith('sweep.weldcrm.serverPipelineKanban.failedToCreateDeal');

    await userEvent.click(screen.getByText('submit deal'));
    expect(screen.queryByText('submit deal')).not.toBeInTheDocument();
  });
});
