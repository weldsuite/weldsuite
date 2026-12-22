import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import WeldKnowTrashPage from './page';

type Trashed = { id: string; title: string; icon: string | null; deletedAt: string };

let trashed: Trashed[] = [];
let canUpdate = true;
const restore = vi.fn(async (_id: string) => undefined);
const push = vi.fn();

vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => canUpdate }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => undefined }));
vi.mock('@/lib/i18n/date-locale', () => ({ useDateLocale: () => ({ dateFnsLocale: undefined }) }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/hooks/queries/use-knowledge-queries', () => ({
  useKnowledgeTrash: () => ({ data: { data: trashed }, isPending: false, isError: false, refetch: vi.fn() }),
  useRestoreKnowledgePage: () => ({ mutateAsync: restore, isPending: false }),
}));

describe('WeldKnow trash', () => {
  beforeEach(() => {
    trashed = [{ id: 'kpag_1', title: 'Handbook', icon: null, deletedAt: '2026-12-01T10:00:00.000Z' }];
    canUpdate = true;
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
});
