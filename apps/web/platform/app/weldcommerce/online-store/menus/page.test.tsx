import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({ dirty: false }));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/components/shared/unsaved-changes-guard', () => ({
  UnsavedChangesGuard: ({ dirty }: { dirty: boolean }) => {
    env.dirty = dirty;
    return null;
  },
}));
vi.mock('../components/store-subpage', () => ({
  StoreSubpage: ({ children }: { children: (site: unknown, permissions: unknown) => ReactNode }) => (
    <div>{children({ id: 'sfs_1' }, { canRead: true, canUpdate: true, canDelete: true })}</div>
  ),
}));
vi.mock('@/hooks/queries/use-online-store-queries', () => {
  const menus = [
    { handle: 'main', title: 'Main menu', items: [], updatedAt: null },
    { handle: 'footer', title: 'Footer menu', items: [], updatedAt: null },
  ];
  return {
    useStoreMenus: () => ({ data: { data: menus }, isPending: false, isError: false, refetch: vi.fn() }),
    useSaveStoreMenu: () => ({ mutateAsync: vi.fn() }),
    useDeleteStoreMenu: () => ({ mutateAsync: vi.fn() }),
  };
});

import StoreMenusPage from './page';

const title = () => (screen.getByLabelText('Name') as HTMLInputElement).value;

beforeEach(() => {
  env.dirty = false;
});

describe('StoreMenusPage', () => {
  it('opens another menu straight away when nothing changed', async () => {
    const user = userEvent.setup();
    render(<StoreMenusPage />);
    await user.click(screen.getByRole('button', { name: /Footer menu/ }));
    expect(title()).toBe('Footer menu');
    expect(env.dirty).toBe(false);
  });

  it('asks before unsaved changes are lost to another menu', async () => {
    const user = userEvent.setup();
    render(<StoreMenusPage />);
    await user.type(screen.getByLabelText('Name'), '!');
    expect(env.dirty).toBe(true);

    await user.click(screen.getByRole('button', { name: /Footer menu/ }));
    await user.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(title()).toBe('Main menu!');

    await user.click(screen.getByRole('button', { name: /Footer menu/ }));
    await user.click(screen.getByRole('button', { name: 'Leave' }));
    expect(title()).toBe('Footer menu');
    expect(env.dirty).toBe(false);
  });

  it('asks before the dialog for a new menu opens', async () => {
    const user = userEvent.setup();
    render(<StoreMenusPage />);
    await user.type(screen.getByLabelText('Name'), '!');
    await user.click(screen.getByRole('button', { name: 'New menu' }));
    expect(screen.getByText('Leave without saving?')).toBeTruthy();
  });
});
