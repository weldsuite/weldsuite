import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import type { DriveFolder } from '@/lib/api/domains/welddrive';
import { MoveToFolderDialog } from './move-to-folder-dialog';

const state = vi.hoisted(() => ({ folders: undefined as unknown, isLoading: false, isError: false }));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english }) };
});
vi.mock('@/hooks/queries/use-drive-queries', () => ({
  useAllDriveFolders: () => ({ data: state.folders && { data: state.folders }, isLoading: state.isLoading, isError: state.isError }),
}));

const words = en.welddrive.moveToFolder;
const picker = en.welddrive.picker.folders;
const folder = (id: string, name: string, extra: Partial<DriveFolder> = {}) =>
  ({ id, name, parentId: null, accessRole: 'owner', ...extra }) as DriveFolder;

const onMove = vi.fn();
const show = () => render(<MoveToFolderDialog open onOpenChange={vi.fn()} itemName="Offer.pdf" currentFolderId={null} onMove={onMove} />);

beforeEach(() => {
  onMove.mockReset();
  Object.assign(state, { folders: undefined, isLoading: false, isError: false });
});

describe('MoveToFolderDialog', () => {
  it('moves into a folder the caller may change, also one inside a folder they can only view', async () => {
    state.folders = [folder('d1', 'Finance', { accessRole: 'viewer' }), folder('d2', 'Invoices', { parentId: 'd1', accessRole: 'editor' })];
    show();
    const finance = screen.getByRole('button', { name: /^Finance/ });
    expect(finance).toBeDisabled();
    expect(finance).toHaveTextContent(picker.viewOnly);
    await userEvent.click(screen.getByRole('button', { name: 'Invoices' }));
    await userEvent.click(screen.getByRole('button', { name: words.moveHere }));
    expect(onMove).toHaveBeenCalledWith('d2');
  });

  it.each([
    ['the folders are loading', { isLoading: true }, picker.loading],
    ['the folders could not be loaded', { isError: true }, picker.loadFailed],
    ['there are no folders', { folders: [] }, words.noFolders],
  ])('says when %s', (_when, answer, text) => {
    Object.assign(state, answer);
    show();
    expect(screen.getByText(text)).toBeInTheDocument();
  });
});
