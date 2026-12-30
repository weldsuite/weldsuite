import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import AddInvoicePage from './page';

vi.mock('../components/invoice-form', () => ({
  InvoiceForm: ({ mode, initialContactId }: { mode: string; initialContactId?: string }) => (
    <p>{`${mode}, customer ${initialContactId ?? 'not picked'}`}</p>
  ),
}));

// jsdom has no scrolling, which the router does after a navigation.
beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
});

/** The page at `url`, under its own route or the one /preview gives it. */
function renderAt(url: string) {
  const root = createRootRoute();
  const paths = ['/weldbooks/invoices/add', '/preview/weldbooks/invoices/add'];
  const routes = paths.map((path) => createRoute({ getParentRoute: () => root, path, component: AddInvoicePage }));
  const router = createRouter({ routeTree: root.addChildren(routes), history: createMemoryHistory({ initialEntries: [url] }) });
  render(<RouterProvider router={router} />);
}

it.each([
  ['/weldbooks/invoices/add?contactId=con_1', 'add, customer con_1'],
  ['/weldbooks/invoices/add', 'add, customer not picked'],
  ['/preview/weldbooks/invoices/add?contactId=con_1', 'add, customer con_1'],
])('opens a new invoice at %s', async (url, text) => {
  renderAt(url);
  expect(await screen.findByText(text)).toBeTruthy();
});
