import { expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { UnsavedChangesGuard } from './unsaved-changes-guard';

async function open(dirty: boolean) {
  const root = createRootRoute({ component: Outlet });
  const editor = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => (
      <>
        <UnsavedChangesGuard dirty={dirty} />
        <Link to={'/list' as string}>Back to the list</Link>
      </>
    ),
  });
  const list = createRoute({ getParentRoute: () => root, path: '/list', component: () => <p>The list</p> });
  const router = createRouter({
    routeTree: root.addChildren([editor, list]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  render(
    <I18nProvider initialLanguage="en">
      <RouterProvider router={router as never} />
    </I18nProvider>,
  );
  const user = userEvent.setup();
  await user.click(await screen.findByText('Back to the list'));
  return user;
}

it('lets someone go who has nothing to lose', async () => {
  await open(false);
  expect(await screen.findByText('The list')).toBeInTheDocument();
});

it('asks first with unsaved changes, and stays or leaves as chosen', async () => {
  const user = await open(true);
  await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
  await waitFor(() => expect(screen.queryByText('Leave without saving?')).not.toBeInTheDocument());
  expect(screen.queryByText('The list')).not.toBeInTheDocument();
  await user.click(screen.getByText('Back to the list'));
  await user.click(await screen.findByRole('button', { name: 'Leave' }));
  expect(await screen.findByText('The list')).toBeInTheDocument();
});
