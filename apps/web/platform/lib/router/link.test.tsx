import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from '@tanstack/react-router';

import { Link } from './link';

afterEach(cleanup);

describe('Link', () => {
  it('is the current page only on its own address, not on the pages below it', async () => {
    const rootRoute = createRootRoute({
      component: () => (
        <>
          <Link href="/weldhost">Dashboard</Link>
          <Link href="/weldhost/domains">Domains</Link>
        </>
      ),
      notFoundComponent: () => null,
    });
    const router = createRouter({
      routeTree: rootRoute,
      history: createMemoryHistory({ initialEntries: ['/weldhost/domains'] }),
    });
    render(<RouterProvider router={router as never} />);

    expect(await screen.findByRole('link', { name: 'Domains' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current');
  });
});
