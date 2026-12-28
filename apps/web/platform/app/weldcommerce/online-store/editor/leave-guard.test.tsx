import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { EditorLeaveGuard } from './leave-guard';

function setup(saveBeforeLeaving: () => Promise<boolean>) {
  const root = createRootRoute({ component: Outlet });
  const store = createRoute({ getParentRoute: () => root, path: '/store', component: () => <p>store</p> });
  const editor = createRoute({
    getParentRoute: () => root,
    path: '/editor',
    component: () => (
      <>
        <p>editor</p>
        <EditorLeaveGuard saveBeforeLeaving={saveBeforeLeaving} />
      </>
    ),
  });
  const history = createMemoryHistory({ initialEntries: ['/editor'] });
  const router = createRouter({ routeTree: root.addChildren([store, editor]), history });
  render(<RouterProvider router={router as never} />);
  return { history, user: userEvent.setup() };
}

describe('EditorLeaveGuard', () => {
  it('leaves without asking once the last change is saved', async () => {
    const save = vi.fn(async () => true);
    const { history } = setup(save);
    await screen.findByText('editor');
    history.push('/store');
    await screen.findByText('store');
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('asks when the change cannot be saved, and stays or leaves as chosen', async () => {
    const { history, user } = setup(async () => false);
    await screen.findByText('editor');
    history.push('/store');
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('editor')).toBeTruthy();

    history.push('/store');
    await user.click(await screen.findByRole('button', { name: 'Leave' }));
    await screen.findByText('store');
  });

  it('does not ask when only the edited template changes', async () => {
    const save = vi.fn(async () => false);
    const { history } = setup(save);
    await screen.findByText('editor');
    history.replace('/editor?template=cart');
    await waitFor(() => expect(history.location.search).toBe('?template=cart'));
    expect(save).not.toHaveBeenCalled();
  });
});
