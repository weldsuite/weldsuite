/**
 * Comprehensive smoke spec for WeldBooks — every authenticated route
 * in the module is verified to load, render the auth shell, and
 * leave no unexpected console errors.
 */

import { expect, test } from '../../fixtures';
import { smokeRoute } from '../../helpers/smoke';

const routes = [
  '/weldbooks',
  '/weldbooks/dashboard',
  '/weldbooks/accounts',
  '/weldbooks/accounts/add',
  '/weldbooks/banking',
  '/weldbooks/banking/import',
  '/weldbooks/banking/reconciliation',
  '/weldbooks/banking/rules',
  '/weldbooks/banking/transactions',
  '/weldbooks/bills',
  '/weldbooks/bills/add',
  '/weldbooks/contacts',
  '/weldbooks/credit-notes',
  '/weldbooks/customers/add',
  '/weldbooks/documents',
  '/weldbooks/invoices',
  '/weldbooks/invoices/add',
  '/weldbooks/journal',
  '/weldbooks/journal/add',
  '/weldbooks/recurring',
  '/weldbooks/recurring/add',
  '/weldbooks/reports',
  '/weldbooks/reports/aged-payables',
  '/weldbooks/reports/aged-receivables',
  '/weldbooks/reports/balance-sheet',
  '/weldbooks/reports/cash-flow',
  '/weldbooks/reports/general-ledger',
  '/weldbooks/reports/profit-loss',
  '/weldbooks/reports/trial-balance',
  '/weldbooks/vat',
];

/** Routes that send you on to another page. */
const redirects = [
  { path: '/weldbooks/customers', to: /\/weldbooks\/contacts\?role=customer/ },
  { path: '/weldbooks/suppliers', to: /\/weldbooks\/contacts\?role=supplier/ },
];

test.describe('WeldBooks · smoke', () => {
  for (const path of routes) {
    test(`${path} loads with no console errors`, async ({ page }) => {
      await smokeRoute(page, { path });
    });
  }

  for (const { path, to } of redirects) {
    test(`${path} redirects with no console errors`, async ({ page }) => {
      await smokeRoute(page, { path, expectedUrl: to });
      await expect(page).toHaveURL(to);
    });
  }
});
