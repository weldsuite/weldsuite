import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import WeldKnowTrashPage from './page';

type Trashed = { id: string; title: string; icon: string | null; deletedAt: string };

let trashed: Trashed[] = [];
let canUpdate = true;
let state = { isPending: false, isError: false };
const refetch = vi.fn();
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const restore = vi.fn(async (_id: string) => undefined);
const push = vi.fn();

vi.mock('sonner', () => ({ toast }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => canUpdate }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => undefined }));
vi.mock('@/lib/i18n/date-locale', () => ({ useDateLocale: () => ({ dateFnsLocale: undefined }) }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/hooks/queries/use-knowledge-queries', () => ({
  useKnowledgeTrash: () => ({ data: { data: trashed }, ...state, refetch }),
  useRestoreKnowledgePage: () => ({ mutateAsync: restore, isPending: false }),
}));

describe('WeldKnow trash', () => {
  beforeEach(() => {
    trashed = [{ id: 'kpag_1', title: 'Handbook', icon: null, deletedAt: '2026-12-01T10:00:00.000Z' }];
    canUpdate = true;
    state = { isPending: false, isError: false };
    vi.clearAllMocks();
    restore.mockClear();
    push.mockClear();
  });

  it('restores a deleted page and opens it', async () => {
    render(<WeldKnowTrashPage />);

    fireEvent.click(screen.getByRole('button', { name: en.weldknow.trash.restore }));

    expect(restore).toHaveBeenCalledWith('kpag_1');
    await waitFor(() => expect(push).toHaveBeenCalledWith('/weldknow/page/kpag_1'));
  });

  it('offers no restore without the permission to change pages', () => {
    canUpdate = false;
    render(<WeldKnowTrashPage />);

    expect(screen.getByText('Handbook')).toBeTruthy();
    expect(screen.queryByRole('button', { name: en.weldknow.trash.restore })).toBeNull();
  });

  it('says when nothing is in the trash', () => {
    trashed = [];
    render(<WeldKnowTrashPage />);

    expect(screen.getByText(en.weldknow.trash.empty)).toBeTruthy();
  });

  it('stays on the trash and says so when a restore fails', async () => {
    restore.mockRejectedValueOnce(new Error('409'));
    render(<WeldKnowTrashPage />);

    fireEvent.click(screen.getByRole('button', { name: en.weldknow.trash.restore }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(en.weldknow.trash.restoreError));
    expect(push).not.toHaveBeenCalled();
  });

  it('offers a retry when the trash does not load', () => {
    state = { isPending: false, isError: true };
    render(<WeldKnowTrashPage />);

    fireEvent.click(screen.getByRole('button'));

    expect(refetch).toHaveBeenCalled();
  });

  it('shows no empty trash while it is loading', () => {
    trashed = [];
    state = { isPending: true, isError: false };
    render(<WeldKnowTrashPage />);

    expect(screen.queryByText(en.weldknow.trash.empty)).toBeNull();
  });
});
