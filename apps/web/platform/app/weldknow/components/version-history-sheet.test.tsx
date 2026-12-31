import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import { VersionHistorySheet } from './version-history-sheet';

const t = en.weldknow.versions;
const versions = [
  { id: 'kver_1', label: 'Before launch', createdAt: '2026-12-01T10:00:00.000Z' },
  { id: 'kver_2', label: null, createdAt: '2026-12-01T09:00:00.000Z' },
];

let state: { data?: { data: typeof versions }; isLoading: boolean; isError: boolean };
const refetch = vi.fn();
const create = vi.fn();
const restore = vi.fn();
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('sonner', () => ({ toast }));
vi.mock('@/lib/i18n/date-locale', () => ({ useDateLocale: () => ({ dateFnsLocale: undefined }) }));
vi.mock('../assistant/format', () => ({ useColleagues: () => ({ knows: () => false, name: () => '' }) }));
vi.mock('@/hooks/queries/use-knowledge-queries', () => ({
  useKnowledgePageVersions: () => ({ ...state, refetch }),
  useCreateKnowledgePageVersion: () => ({ mutateAsync: create, isPending: false }),
  useRestoreKnowledgePageVersion: () => ({ mutateAsync: restore, isPending: false }),
}));

const onRestored = vi.fn();
const renderSheet = (canEdit = true) =>
  render(<VersionHistorySheet pageId="kpag_1" open onOpenChange={vi.fn()} onRestored={onRestored} canEdit={canEdit} />);

async function restoreFirst() {
  fireEvent.click(screen.getAllByRole('button', { name: t.restore })[0]);
  const dialog = (await screen.findByText(t.restoreTitle)).closest<HTMLElement>('[role="alertdialog"], [role="dialog"]')!;
  fireEvent.click(within(dialog).getByRole('button', { name: t.restore }));
}

describe('VersionHistorySheet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state = { data: { data: versions }, isLoading: false, isError: false };
    create.mockResolvedValue(undefined);
    restore.mockResolvedValue({ data: { id: 'kpag_1', contentJson: [] } });
  });

  it('hands over the restored page after a confirmation', async () => {
    renderSheet();
    expect(screen.getByText(t.autoSnapshot)).toBeTruthy();

    await restoreFirst();

    await waitFor(() => expect(onRestored).toHaveBeenCalledWith({ id: 'kpag_1', contentJson: [] }));
    expect(restore).toHaveBeenCalledWith({ pageId: 'kpag_1', versionId: 'kver_1' });
  });

  it('leaves the page alone when a restore fails', async () => {
    restore.mockRejectedValue(new Error('500'));
    renderSheet();

    await restoreFirst();

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(t.restoreError));
    expect(onRestored).not.toHaveBeenCalled();
  });

  it('saves a named version on Enter, but not while an input method is composing', async () => {
    renderSheet();
    const input = screen.getByLabelText(t.createLabel);
    fireEvent.change(input, { target: { value: ' Draft ' } });

    const composing = createEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent(input, composing);
    expect(create).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(create).toHaveBeenCalledWith({ pageId: 'kpag_1', label: 'Draft' }));
  });

  it('saves one version when Enter is pressed twice', async () => {
    let finish = () => {};
    create.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
    renderSheet();
    const input = screen.getByLabelText(t.createLabel);
    fireEvent.change(input, { target: { value: 'Draft' } });

    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter' });
    finish();

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(t.createSuccess));
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('offers a retry when the versions do not load', () => {
    state = { isLoading: false, isError: true };
    renderSheet(false);

    expect(screen.queryByText(t.empty)).toBeNull();
    const retry = screen.getAllByRole('button').find((button) => !/close/i.test(button.textContent ?? ''));
    fireEvent.click(retry!);
    expect(refetch).toHaveBeenCalled();
  });

  it('only lists the versions for someone who may not edit', () => {
    renderSheet(false);

    expect(screen.getByText('Before launch')).toBeTruthy();
    expect(screen.queryByRole('button', { name: t.restore })).toBeNull();
    expect(screen.queryByLabelText(t.createLabel)).toBeNull();
  });
});
