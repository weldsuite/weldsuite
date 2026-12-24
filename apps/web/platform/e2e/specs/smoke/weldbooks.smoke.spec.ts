/**
 * Comprehensive smoke spec for WeldBooks — every authenticated route
 * in the module is verified to load, render the auth shell, and
 * leave no unexpected console errors.
 */

import { test } from '../../fixtures';
import { smokeRoute, type SmokeRoute } from '../../helpers/smoke';

const routes: SmokeRoute[] = [
  { path: '/weldbooks' },
  { path: '/weldbooks/dashboard' },
  { path: '/weldbooks/accounts' },
  { path: '/weldbooks/accounts/add' },
  { path: '/weldbooks/banking' },
  { path: '/weldbooks/banking/import' },
  { path: '/weldbooks/banking/reconciliation' },
  { path: '/weldbooks/banking/rules' },
  { path: '/weldbooks/banking/transactions' },
  { path: '/weldbooks/bills' },
  { path: '/weldbooks/bills/add' },
  { path: '/weldbooks/contacts' },
  { path: '/weldbooks/credit-notes' },
  { path: '/weldbooks/customers', expectedUrl: /\/weldbooks\/contacts\?role=customer/ },
  { path: '/weldbooks/customers/add' },
  { path: '/weldbooks/documents' },
  { path: '/weldbooks/invoices' },
  { path: '/weldbooks/invoices/add' },
  { path: '/weldbooks/journal' },
  { path: '/weldbooks/journal/add' },
  { path: '/weldbooks/recurring' },
  { path: '/weldbooks/recurring/add' },
  { path: '/weldbooks/reports' },
  { path: '/weldbooks/reports/aged-payables' },
  { path: '/weldbooks/reports/aged-receivables' },
  { path: '/weldbooks/reports/balance-sheet' },
  { path: '/weldbooks/reports/cash-flow' },
  { path: '/weldbooks/reports/general-ledger' },
  { path: '/weldbooks/reports/profit-loss' },
  { path: '/weldbooks/reports/trial-balance' },
  { path: '/weldbooks/suppliers', expectedUrl: /\/weldbooks\/contacts\?role=supplier/ },
  { path: '/weldbooks/vat' },
];

test.describe('WeldBooks · smoke', () => {
  for (const route of routes) {
    test(`${route.path} loads with no console errors`, async ({ page }) => {
      await smokeRoute(page, route);
    });
  }
});
