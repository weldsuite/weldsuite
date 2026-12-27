import { useEffect, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from '@tanstack/react-router';
import { renderWithProviders } from '@/app/weldbooks/invoices/components/test-utils';
import { useLeaveGuard } from './use-leave-guard';

const closed = vi.fn();
const TITLE = 'Leave without saving?';

/** A form that fills in its own currency after loading, as the WeldBooks forms do. */
function Form() {
  const [name, setName] = useState('');
  const [currency, setCurrency] = useState('');
  const { allowLeave, confirmLeave, leaveDialog } = useLeaveGuard(() => ({ name, currency }));
  useEffect(() => setCurrency('EUR'), []);
  return (
    <>
      <input aria-label="Name" value={name} onChange={(event) => setName(event.target.value)} />
      <span>{currency}</span>
      <button type="button" onClick={allowLeave}>
        save
      </button>
      <button type="button" onClick={() => confirmLeave(closed)}>
        close panel
      </button>
      {leaveDialog}
    </>
  );
}

async function openForm() {
  const root = createRootRoute({ component: Outlet });
  const form = createRoute({ getParentRoute: () => root, path: '/form', component: Form });
  const list = createRoute({ getParentRoute: () => root, path: '/list', component: () => <p>the list</p> });
  const router = createRouter({
    routeTree: root.addChildren([form, list]),
    history: createMemoryHistory({ initialEntries: ['/form'] }),
  });
  const go = (href: string) => void router.history.push(href);
  renderWithProviders(<RouterProvider router={router as never} />);
  await screen.findByText('EUR');
  return { go, user: userEvent.setup() };
}

describe('useLeaveGuard', () => {
  beforeEach(() => closed.mockReset());

  it('asks before leaving a form that was filled in: staying keeps it, leaving goes on', async () => {
    const { go, user } = await openForm();
    await user.type(screen.getByLabelText('Name'), 'Acme');
    go('/list');
    expect(await screen.findByText(TITLE)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(screen.queryByText(TITLE)).not.toBeInTheDocument());
    expect(screen.getByLabelText('Name')).toHaveValue('Acme');

    go('/list');
    await user.click(await screen.findByRole('button', { name: 'Leave' }));
    expect(await screen.findByText('the list')).toBeInTheDocument();
  });

  it('does not ask for what the form filled in itself', async () => {
    const { go, user } = await openForm();
    await user.click(screen.getByLabelText('Name'));
    go('/list');
    expect(await screen.findByText('the list')).toBeInTheDocument();
  });

  it('does not ask after a save, or when only the query changes', async () => {
    const { go, user } = await openForm();
    await user.type(screen.getByLabelText('Name'), 'Acme');
    go('/form?stack=invoice:inv_1');
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'save' }));
    go('/list');
    expect(await screen.findByText('the list')).toBeInTheDocument();
  });

  it('asks before a panel closes, only when there is something to lose', async () => {
    const { user } = await openForm();
    await user.click(screen.getByRole('button', { name: 'close panel' }));
    expect(closed).toHaveBeenCalledTimes(1);
    await user.type(screen.getByLabelText('Name'), 'Acme');
    await user.click(screen.getByRole('button', { name: 'close panel' }));
    expect(closed).toHaveBeenCalledTimes(1);
    await user.click(await screen.findByRole('button', { name: 'Leave' }));
    expect(closed).toHaveBeenCalledTimes(2);
  });
});
