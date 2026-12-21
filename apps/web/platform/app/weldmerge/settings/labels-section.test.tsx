import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import type { MergeLabelDto } from '@weldsuite/app-api-client/schemas/weldmerge';
import { LabelsSection } from './labels-section';

const tl = en.weldmerge.settings.labels;

const state = vi.hoisted(() => ({
  can: true,
  labels: { isLoading: false, isError: false, data: [] as unknown[], refetch: vi.fn() },
  teams: { data: [{ id: 'mtm_1', name: 'Platform', key: 'PLAT' }] as unknown[] },
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en' }) };
});
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => state.can }));
vi.mock('sonner', () => ({ toast: state.toast }));
vi.mock('@/hooks/queries/use-weldmerge-queries', () => ({
  useMergeLabels: () => state.labels,
  useMergeTeams: () => state.teams,
  useCreateMergeLabel: () => ({ mutateAsync: state.create, isPending: false }),
  useUpdateMergeLabel: () => ({ mutateAsync: state.update, isPending: false }),
  useDeleteMergeLabel: () => ({ mutateAsync: state.remove, isPending: false }),
}));

function label(over: Partial<MergeLabelDto> & { id: string }): MergeLabelDto {
  return { name: 'bug', color: '#ff0000', teamId: null, ...over } as MergeLabelDto;
}

const ROW_MENU = 'Open row actions';

beforeAll(() => {
  // Radix Select needs pointer capture and scrolling, which jsdom lacks.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => undefined;
  Element.prototype.releasePointerCapture = () => undefined;
  Element.prototype.scrollIntoView = () => undefined;
});

beforeEach(() => {
  state.can = true;
  state.labels = { isLoading: false, isError: false, data: [], refetch: vi.fn() };
  state.create = vi.fn().mockResolvedValue({});
  state.update = vi.fn().mockResolvedValue({});
  state.remove = vi.fn().mockResolvedValue(undefined);
  state.toast.error.mockReset();
});

describe('LabelsSection', () => {
  it('shows a loader while loading', () => {
    state.labels = { ...state.labels, isLoading: true };
    render(<LabelsSection />);
    expect(screen.queryByText(tl.title)).not.toBeInTheDocument();
  });

  it('offers a retry when loading fails', () => {
    state.labels = { ...state.labels, isError: true };
    render(<LabelsSection />);
    fireEvent.click(screen.getByRole('button', { name: en.weldmerge.retry }));
    expect(state.labels.refetch).toHaveBeenCalled();
  });

  it('keeps the table with headers and one line when empty', () => {
    render(<LabelsSection />);
    expect(screen.getByText(tl.empty)).toBeInTheDocument();
    expect(screen.getByText(tl.team)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: tl.new })).toHaveLength(1);
  });

  it('lists labels with their team or the whole workspace', () => {
    state.labels.data = [label({ id: 'l1' }), label({ id: 'l2', name: 'ui', teamId: 'mtm_1' }), label({ id: 'l3', name: 'x', teamId: 'gone' })];
    render(<LabelsSection />);
    expect(screen.getByText('bug')).toBeInTheDocument();
    expect(screen.getByText(tl.workspaceWide)).toBeInTheDocument();
    expect(screen.getByText('Platform')).toBeInTheDocument();
  });

  it('has no add, edit or delete without permission', () => {
    state.can = false;
    state.labels.data = [label({ id: 'l1' })];
    render(<LabelsSection />);
    expect(screen.queryByRole('button', { name: tl.new })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ROW_MENU })).not.toBeInTheDocument();
  });

  it('creates a label, refusing an empty name first', async () => {
    const user = userEvent.setup();
    render(<LabelsSection />);
    await user.click(screen.getByRole('button', { name: tl.new }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: tl.create }));
    expect(await within(dialog).findByText(tl.nameRequired)).toBeInTheDocument();
    expect(state.create).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText(tl.name), 'feature');
    await user.click(within(dialog).getByRole('button', { name: tl.create }));
    await waitFor(() =>
      expect(state.create).toHaveBeenCalledWith({ name: 'feature', color: '#94a3b8', teamId: null }),
    );
  });

  it('creates a label for a team', async () => {
    const user = userEvent.setup();
    render(<LabelsSection />);
    await user.click(screen.getByRole('button', { name: tl.new }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(tl.name), 'feature');
    await user.click(within(dialog).getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'Platform (PLAT)' }));
    await user.click(within(dialog).getByRole('button', { name: tl.create }));
    await waitFor(() =>
      expect(state.create).toHaveBeenCalledWith({ name: 'feature', color: '#94a3b8', teamId: 'mtm_1' }),
    );
  });

  it('closes the dialog from Cancel and toasts a failed save', async () => {
    const user = userEvent.setup();
    state.create = vi.fn().mockRejectedValue(new Error('boom'));
    render(<LabelsSection />);
    await user.click(screen.getByRole('button', { name: tl.new }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(tl.name), 'feature');
    await user.click(within(dialog).getByRole('button', { name: tl.create }));
    await waitFor(() => expect(state.toast.error).toHaveBeenCalledWith(tl.saveFailed));
    await user.click(within(dialog).getByRole('button', { name: en.common.actions.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('edits a label from the row click and from the menu', async () => {
    const user = userEvent.setup();
    state.labels.data = [label({ id: 'l1' })];
    render(<LabelsSection />);
    await user.click(screen.getByRole('button', { name: 'bug' }));
    let dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('combobox')).not.toBeInTheDocument();
    await user.clear(within(dialog).getByLabelText(tl.name));
    await user.type(within(dialog).getByLabelText(tl.name), 'defect');
    await user.click(within(dialog).getByRole('button', { name: tl.save }));
    await waitFor(() =>
      expect(state.update).toHaveBeenCalledWith({ id: 'l1', input: { name: 'defect', color: '#ff0000' } }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: en.common.actions.edit }));
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(tl.edit)).toBeInTheDocument();
  });

  it('deletes a label once confirmed, and toasts a failure', async () => {
    const user = userEvent.setup();
    state.labels.data = [label({ id: 'l1' })];
    state.remove = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(undefined);
    render(<LabelsSection />);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await user.click(screen.getByRole('button', { name: ROW_MENU }));
      await user.click(await screen.findByRole('menuitem', { name: en.common.actions.delete }));
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent(tl.deleteTitle);
      fireEvent.click(within(dialog).getByRole('button', { name: en.common.actions.delete }));
      await waitFor(() => expect(state.remove).toHaveBeenCalledTimes(attempt + 1));
      if (attempt === 0) {
        await waitFor(() => expect(state.toast.error).toHaveBeenCalledWith(tl.deleteFailed));
        await user.click(within(dialog).getByRole('button', { name: en.common.actions.cancel }));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      }
    }
    expect(state.remove).toHaveBeenLastCalledWith('l1');
  });
});
