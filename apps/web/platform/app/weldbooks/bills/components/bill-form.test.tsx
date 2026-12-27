import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BillDetail } from '@/lib/api/domains/weldbooks';
import type { TaxPreviewRequest } from '@/lib/api/domains/weldbooks-sales-tax-preview';
import type { TaxPreviewState } from '@/hooks/queries/use-weldbooks-tax-preview';

const env = vi.hoisted(() => ({
  us: true,
  previewState: null as unknown,
  requests: [] as unknown[],
  /** The suppliers the picker lists. */
  suppliers: [{ id: 'sup_1', name: 'Dell' }] as Array<{ id: string; name: string }>,
  /** The supplier's payment terms in days, when set. */
  supplierTerms: null as number | null,
  /** The account a line without one is booked to, when known. */
  defaultAccount: null as { id: string; code: string; name: string } | null,
  taxRates: [
    { id: 'tax_21', name: 'BTW 21%', rate: '21', type: 'both', taxCategoryCode: 'standard', isDefault: false, isActive: true },
    { id: 'tax_sales', name: 'BTW verkoop 9%', rate: '9', type: 'sales', taxCategoryCode: 'reduced', isDefault: false, isActive: true },
    { id: 'tax_purchase', name: 'BTW inkoop 21%', rate: '21', type: 'purchase', taxCategoryCode: 'standard', isDefault: false, isActive: true },
    { id: 'tax_low', name: 'Laag tarief', rate: '9', type: 'both', taxCategoryCode: 'reduced', isDefault: false, isActive: true },
  ] as Array<{ id: string; name: string; rate: string; type: string; taxCategoryCode: string; isDefault: boolean; isActive: boolean }>,
}));

vi.mock('@/lib/router', async () => {
  const { HrefLink } = await import('@/app/weldbooks/invoices/components/test-utils');
  return { Link: HrefLink, useRouter: () => ({ push: vi.fn(), back: vi.fn() }) };
});
vi.mock('@tanstack/react-router', async () => {
  const { RouteLink } = await import('@/app/weldbooks/invoices/components/test-utils');
  return { Link: RouteLink, useBlocker: () => ({ proceed: vi.fn(), reset: vi.fn(), status: 'idle' }) };
});
vi.mock('@/hooks/queries/use-accounting-queries', () => ({
  useAccountingCustomer: () => ({ data: { data: { id: 'sup_1', name: 'Dell', billingAddress: null, paymentTermsDays: env.supplierTerms } } }),
  useAccountingCustomers: () => ({ data: { data: env.suppliers }, isLoading: false }),
  useAccountingContactSearch: () => async () => env.suppliers,
  useBillDefaultExpenseAccount: () => ({ data: env.defaultAccount }),
  useAccountingTaxRates: () => ({ data: { data: env.taxRates } }),
  useAccountingAccounts: () => ({
    data: {
      data: [
        { id: 'acc_1', code: '6100', name: 'Equipment', form1099Box: null },
        { id: 'acc_2', code: '6200', name: 'Contractors', form1099Box: 'nec_1' },
      ],
    },
  }),
  useDimensionValues: () => ({
    data: [{ id: 'dim_c1', entityId: 'e', dimension: 'class', name: 'Retail', code: null, parentId: null, isActive: true }],
  }),
}));
vi.mock('@/hooks/queries/use-projects-queries', () => ({
  useProjects: () => ({ data: { data: [{ id: 'proj_1', name: 'Portal' }] }, isLoading: false, isError: false }),
  useProject: () => ({ data: undefined }),
}));
// The popup has its own tests; here it only hands back the supplier it "created".
vi.mock('@/app/weldbooks/customers/components/quick-add-contact-dialog', () => ({
  QuickAddContactDialog: ({ open, onCreated }: { open: boolean; onCreated: (id: string) => void }) =>
    open ? (
      <button type="button" onClick={() => onCreated('sup_new')}>
        quick add supplier saved
      </button>
    ) : null,
}));
vi.mock('@/lib/weldbooks/use-jurisdiction', () => {
  const labels = {
    tax: 'Tax',
    taxRate: 'Tax rate',
    noTax: 'No tax',
    supplier: 'Vendor',
    supplierAddress: 'Vendor address',
  };
  return {
    useCurrentJurisdiction: () => ({ features: { salesTax: env.us, form1099: env.us }, isResolved: true }),
    useJurisdictionLabels: () => ({ labels, features: { salesTax: env.us, form1099: env.us }, isResolved: true }),
  };
});
vi.mock('@/lib/weldbooks/use-weldbooks-format', () => ({
  useWeldbooksFormat: () => ({
    formatMoney: (value: number | string) => `$${Number(value).toFixed(2)}`,
    entityCurrency: 'USD',
    today: () => '2026-03-01',
    entity: { address: { line1: '1 Main St', city: 'Austin', state: 'TX', postalCode: '78701', country: 'US' } },
  }),
}));
vi.mock('@/hooks/queries/use-weldbooks-tax-preview', () => ({
  useTaxPreview: (request: TaxPreviewRequest | null) => {
    env.requests.push(request);
    return env.previewState;
  },
}));

import { BillForm } from './bill-form';
import { polyfillRadixSelect, previewResult, renderWithProviders } from '@/app/weldbooks/invoices/components/test-utils';

function previewState(overrides: Partial<TaxPreviewState> = {}): TaxPreviewState {
  return {
    result: previewResult({
      subtotal: '1000.00',
      taxTotal: '82.50',
      total: '1082.50',
      lines: [{ index: 0, id: 'line_0', lineTotal: '1000.00', taxAmount: '82.50', lineTotalWithTax: '1082.50', taxRate: '8.25', taxRateId: null, taxCode: null }],
    }),
    isCalculating: false,
    error: null,
    errorCode: null,
    isStale: false,
    ...overrides,
  };
}

function bill(overrides: Record<string, unknown> = {}): BillDetail {
  return {
    id: 'bil_1',
    billNumber: 'BILL-1',
    type: 'standard',
    status: 'draft',
    contactId: 'sup_1',
    contactName: 'Dell',
    issueDate: '2026-03-01',
    dueDate: '2026-03-31',
    currency: 'USD',
    subtotal: '1000.00',
    taxTotal: '82.50',
    total: '1082.50',
    amountPaid: '0',
    balanceDue: '1082.50',
    externalReference: null,
    approvalStatus: null,
    notes: null,
    internalNotes: null,
    createdAt: '2026-03-01T00:00:00Z',
    vendorAddress: { line1: '1 Dell Way', city: 'Round Rock', state: 'TX', postalCode: '78682', country: 'US' },
    items: [
      {
        id: 'bli_1',
        billId: 'bil_1',
        description: 'Laptop',
        quantity: '1.0000',
        unitPrice: '1000.0000',
        unit: null,
        discountPercent: '0.00',
        taxRateId: null,
        taxRate: '8.2500',
        taxAmount: '82.50',
        lineTotal: '1000.00',
        lineTotalWithTax: '1082.50',
        accountId: 'acc_1',
        sortOrder: 0,
        taxCode: null,
        accrueUseTax: false,
        form1099Box: null,
        classId: null,
        locationId: null,
      },
    ],
    ...overrides,
  } as unknown as BillDetail;
}

const lastRequest = () => env.requests.at(-1) as TaxPreviewRequest | null;

describe('BillForm', { timeout: 30_000 }, () => {
  beforeAll(polyfillRadixSelect);
  beforeEach(() => {
    env.us = true;
    env.previewState = previewState();
    env.requests = [];
    env.suppliers = [{ id: 'sup_1', name: 'Dell' }];
    env.defaultAccount = null;
    env.supplierTerms = null;
    for (const rate of env.taxRates) rate.isDefault = false;
  });

  describe('line inputs', () => {
    it('replaces the default quantity when the user types over it', async () => {
      const user = userEvent.setup();
      const onSubmit = vi.fn();
      renderWithProviders(<BillForm mode="edit" bill={bill()} onSubmit={onSubmit} />);

      const qty = screen.getAllByLabelText('Qty')[0] as HTMLInputElement;
      await user.click(qty);
      await user.keyboard('3');
      expect(qty.value).toBe('3');

      await user.click(screen.getByRole('button', { name: /Update bill/ }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(onSubmit.mock.calls[0][0].items[0].quantity).toBe('3');
    });
  });

  describe('US bill', () => {
    it('shows the vendor tax as part of the cost, with the totals the server calculated', () => {
      renderWithProviders(<BillForm mode="edit" bill={bill()} onSubmit={vi.fn()} />);

      expect(screen.getByText(/part of the cost of the item/)).toBeInTheDocument();
      expect(screen.getByText('Sales tax paid (part of cost)')).toBeInTheDocument();
      expect(screen.getByRole('columnheader', { name: 'Cost with tax' })).toBeInTheDocument();
      expect(screen.getByText('$82.50')).toBeInTheDocument();
      expect(screen.getAllByText('$1082.50').length).toBeGreaterThan(0);
    });

    it('sends the accrue-use-tax flag, the tax code, the vendor rate, the 1099 box and the delivery address', async () => {
      const user = userEvent.setup();
      const onSubmit = vi.fn();
      renderWithProviders(<BillForm mode="edit" bill={bill()} onSubmit={onSubmit} />);

      await user.clear(screen.getByLabelText('Sales tax charged by vendor (%)'));
      await user.click(screen.getByLabelText('Accrue use tax'));
      await user.click(screen.getByRole('combobox', { name: 'Tax code' }));
      await user.click(await screen.findByRole('option', { name: 'Services' }));
      await user.click(screen.getByRole('combobox', { name: '1099 box' }));
      await user.click(await screen.findByRole('option', { name: 'Omit from 1099' }));
      await user.click(screen.getByRole('combobox', { name: 'Class' }));
      await user.click(await screen.findByRole('option', { name: 'Retail' }));
      await user.click(screen.getByLabelText('Delivered to a different address than my business address'));
      await user.click(screen.getByRole('button', { name: /Update bill/ }));

      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      const payload = onSubmit.mock.calls[0][0];
      expect(payload.deliveryAddress).toMatchObject({ city: 'Austin', state: 'TX', postalCode: '78701' });
      expect(payload.items[0]).toEqual({
        description: 'Laptop',
        quantity: '1',
        unitPrice: '1000',
        taxRateId: null,
        accountId: 'acc_1',
        taxCode: 'services',
        accrueUseTax: true,
        form1099Box: 'omit',
        classId: 'dim_c1',
        locationId: null,
        projectId: null,
      });
    });

    it('asks the server for the use tax of the bill at its delivery address', async () => {
      const user = userEvent.setup();
      renderWithProviders(<BillForm mode="edit" bill={bill()} onSubmit={vi.fn()} />);

      await user.click(screen.getByLabelText('Accrue use tax'));

      expect(lastRequest()).toMatchObject({
        kind: 'bill',
        contactId: 'sup_1',
        deliveryAddress: null,
        items: [{ description: 'Laptop', quantity: '1', unitPrice: '1000', taxRate: '8.25', accrueUseTax: true, taxCode: null }],
      });
    });

    it('names the 1099 box the account gives a line by default', async () => {
      const user = userEvent.setup();
      const onSubmit = vi.fn();
      const contractor = bill();
      Object.assign(contractor.items[0], { accountId: 'acc_2' });
      renderWithProviders(<BillForm mode="edit" bill={contractor} onSubmit={onSubmit} />);

      expect(screen.getByRole('combobox', { name: '1099 box' })).toHaveTextContent(
        'Account default (1099-NEC (1): Nonemployee compensation)',
      );

      await user.click(screen.getByRole('button', { name: /Update bill/ }));
      // The default is not sent as a box: the account decides.
      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(onSubmit.mock.calls[0][0].items[0].form1099Box).toBeNull();
    });

    it('does not accrue use tax unless it is turned on, and clears a stored delivery address by default', async () => {
      const user = userEvent.setup();
      const onSubmit = vi.fn();
      renderWithProviders(<BillForm mode="edit" bill={bill()} onSubmit={onSubmit} />);

      await user.click(screen.getByRole('button', { name: /Update bill/ }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      const payload = onSubmit.mock.calls[0][0];
      expect(payload.items[0]).toMatchObject({ accrueUseTax: false, taxRate: '8.25', form1099Box: null });
      expect(payload.deliveryAddress).toBeNull();
    });

    it('shows the engine being unavailable inline and keeps the last totals', () => {
      env.previewState = previewState({
        error: Object.assign(new Error('down'), { code: 'TAX_ENGINE_UNAVAILABLE', status: 503 }),
        errorCode: 'TAX_ENGINE_UNAVAILABLE',
        isStale: true,
      });
      renderWithProviders(<BillForm mode="edit" bill={bill()} onSubmit={vi.fn()} />);
      expect(screen.getByTestId('engine-unavailable')).toBeInTheDocument();
      expect(screen.getAllByText('$1082.50').length).toBeGreaterThan(0);
    });

    it('lists the use tax the server accrued on the bill apart from the vendor tax', () => {
      env.previewState = previewState({
        result: previewResult({
          taxBreakdown: [
            {
              taxRateName: 'Texas',
              taxRate: 6.25,
              taxableAmount: 1000,
              taxAmount: 62.5,
              jurisdictionCode: 'TX',
              jurisdictionName: 'Texas',
              jurisdictionLevel: 'state',
              kind: 'use',
              selfAssessed: true,
            },
          ],
        }),
      });
      renderWithProviders(<BillForm mode="edit" bill={bill()} onSubmit={vi.fn()} />);

      const panel = screen.getByTestId('document-tax-panel');
      expect(within(panel).getByText('Use tax accrued')).toBeInTheDocument();
      expect(within(panel).getByText('$62.50')).toBeInTheDocument();
    });
  });

  describe('Dutch bill', () => {
    beforeEach(() => {
      env.us = false;
      env.previewState = previewState({ result: previewResult({ engine: null, shipToState: null }) });
    });

    it('keeps the VAT rate picker and sends no sales tax fields', async () => {
      const user = userEvent.setup();
      const onSubmit = vi.fn();
      const dutch = bill();
      Object.assign(dutch.items[0], { taxRateId: 'tax_21', taxRate: '21.0000' });
      renderWithProviders(<BillForm mode="edit" bill={dutch} onSubmit={onSubmit} />);

      expect(screen.getByRole('combobox', { name: 'Tax rate' })).toBeInTheDocument();
      expect(screen.queryByLabelText('Accrue use tax')).not.toBeInTheDocument();
      expect(screen.queryByText('Delivery address')).not.toBeInTheDocument();
      expect(lastRequest()?.items[0]).toMatchObject({ taxRateId: 'tax_21' });
      expect(lastRequest()?.items[0]).not.toHaveProperty('accrueUseTax');
      expect(lastRequest()).not.toHaveProperty('deliveryAddress');

      await user.click(screen.getByRole('button', { name: /Update bill/ }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      const payload = onSubmit.mock.calls[0][0];
      expect(payload).not.toHaveProperty('deliveryAddress');
      expect(payload.items[0]).toMatchObject({ taxRateId: 'tax_21', quantity: '1', unitPrice: '1000' });
      expect(payload.items[0]).not.toHaveProperty('accrueUseTax');
      expect(payload.items[0]).not.toHaveProperty('form1099Box');
    });

    it('tags a line with a WeldFlow project, keeps a stored tag and takes it off again', async () => {
      const user = userEvent.setup();
      const onSubmit = vi.fn();
      const tagged = bill();
      Object.assign(tagged.items[0], { projectId: 'proj_1' });
      renderWithProviders(<BillForm mode="edit" bill={tagged} onSubmit={onSubmit} />);

      expect(screen.getByRole('combobox', { name: 'Project' })).toHaveTextContent('Portal');
      await user.click(screen.getByRole('button', { name: /Update bill/ }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(onSubmit.mock.calls[0][0].items[0].projectId).toBe('proj_1');

      await user.click(screen.getByRole('combobox', { name: 'Project' }));
      await user.click(await screen.findByRole('option', { name: 'No project' }));
      await user.click(screen.getByRole('button', { name: /Update bill/ }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
      expect(onSubmit.mock.calls[1][0].items[0].projectId).toBeNull();
    });

    it('sends the project picked on a new line', async () => {
      const user = userEvent.setup();
      const onSubmit = vi.fn();
      renderWithProviders(<BillForm mode="edit" bill={bill()} onSubmit={onSubmit} />);

      expect(screen.getByRole('combobox', { name: 'Project' })).toHaveTextContent('No project');
      await user.click(screen.getByRole('combobox', { name: 'Project' }));
      await user.click(await screen.findByRole('option', { name: 'Portal' }));
      await user.click(screen.getByRole('button', { name: /Update bill/ }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(onSubmit.mock.calls[0][0].items[0].projectId).toBe('proj_1');
    });

    it('offers purchase and both rates on a bill line, never a sales-only rate', async () => {
      const user = userEvent.setup();
      renderWithProviders(<BillForm mode="edit" bill={bill()} onSubmit={vi.fn()} />);

      await user.click(screen.getByRole('combobox', { name: 'Tax rate' }));
      // The name carries its percentage already, so none is added; the both rate that has a purchase twin is hidden.
      expect(await screen.findByRole('option', { name: 'BTW inkoop 21%' })).toBeInTheDocument();
      expect(screen.getByRole('option', { name: 'Laag tarief (9%)' })).toBeInTheDocument();
      expect(screen.queryByRole('option', { name: /^BTW 21%/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('option', { name: /BTW verkoop/ })).not.toBeInTheDocument();
    });

    it('starts a new bill line on the purchase twin of the default rate, and so does an added line', async () => {
      env.taxRates.find((rate) => rate.id === 'tax_21')!.isDefault = true;
      const user = userEvent.setup();
      const onSubmit = vi.fn();
      renderWithProviders(<BillForm mode="add" onSubmit={onSubmit} />);

      await waitFor(() => expect(screen.getByRole('combobox', { name: 'Tax rate' })).toHaveTextContent('BTW inkoop 21%'));
      await user.click(screen.getByRole('button', { name: 'Add line' }));
      const pickers = screen.getAllByRole('combobox', { name: 'Tax rate' });
      expect(pickers).toHaveLength(2);
      expect(pickers[1]).toHaveTextContent('BTW inkoop 21%');
    });

    it("makes a new bill due after the supplier's payment terms, from the issue date", async () => {
      env.supplierTerms = 14;
      const user = userEvent.setup();
      renderWithProviders(<BillForm mode="add" prefill={{ matchedContactId: 'sup_1', issueDate: '2026-11-17' }} onSubmit={vi.fn()} />);

      const due = screen.getByLabelText('Due date') as HTMLInputElement;
      await waitFor(() => expect(due.value).toBe('2026-12-01'));
      const issue = screen.getByLabelText('Issue date') as HTMLInputElement;
      await user.clear(issue);
      await user.type(issue, '2026-11-20');
      await waitFor(() => expect(due.value).toBe('2026-12-04'));
    });

    it('keeps a due date the user picked over the payment terms', async () => {
      env.supplierTerms = 14;
      const user = userEvent.setup();
      renderWithProviders(<BillForm mode="add" prefill={{ matchedContactId: 'sup_1', issueDate: '2026-11-17' }} onSubmit={vi.fn()} />);

      const due = screen.getByLabelText('Due date') as HTMLInputElement;
      await waitFor(() => expect(due.value).toBe('2026-12-01'));
      await user.clear(due);
      await user.type(due, '2026-12-24');
      const issue = screen.getByLabelText('Issue date') as HTMLInputElement;
      await user.clear(issue);
      await user.type(issue, '2026-11-20');
      expect(due.value).toBe('2026-12-24');
    });

    it('leaves a new bill line without a rate when the workspace has no default', () => {
      renderWithProviders(<BillForm mode="add" onSubmit={vi.fn()} />);
      expect(screen.getByRole('combobox', { name: 'Tax rate' })).toHaveTextContent('No tax');
    });

    it('shows the default account as the placeholder of the line account picker', () => {
      env.defaultAccount = { id: 'acc_gen', code: '4999', name: 'General expenses' };
      renderWithProviders(<BillForm mode="add" onSubmit={vi.fn()} />);
      expect(screen.getByRole('combobox', { name: 'Account' })).toHaveTextContent('Default: 4999 — General expenses');
    });

    it('picks a line account by searching the chart', async () => {
      const user = userEvent.setup();
      const onSubmit = vi.fn();
      renderWithProviders(<BillForm mode="edit" bill={bill()} onSubmit={onSubmit} />);

      await user.click(screen.getByRole('combobox', { name: 'Account' }));
      await user.type(await screen.findByPlaceholderText('Search by code or name'), 'Contr');
      await user.click(screen.getByRole('option', { name: /Contractors/ }));
      await user.click(screen.getByRole('button', { name: /Update bill/ }));

      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(onSubmit.mock.calls[0][0].items[0].accountId).toBe('acc_2');
    });

    it('offers to add the first supplier when there are none, and selects the new one', async () => {
      env.suppliers = [];
      const user = userEvent.setup();
      const onSubmit = vi.fn();
      renderWithProviders(<BillForm mode="add" onSubmit={onSubmit} />);

      expect(screen.getByText('No suppliers yet')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Add supplier' }));
      env.suppliers = [{ id: 'sup_new', name: 'New supplier BV' }];
      await user.click(await screen.findByRole('button', { name: 'quick add supplier saved' }));
      await user.type(screen.getByPlaceholderText('Description'), 'Hosting');
      await user.click(screen.getByRole('button', { name: /Create bill/i }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(onSubmit.mock.calls[0][0].contactId).toBe('sup_new');
    });

    it('sends the currency, and a typed exchange rate for a currency other than the entity base', async () => {
      const user = userEvent.setup();
      const onSubmit = vi.fn();
      renderWithProviders(<BillForm mode="edit" bill={bill()} onSubmit={onSubmit} />);

      expect(screen.getByLabelText('Currency')).toBeInTheDocument();
      expect(screen.queryByLabelText('Exchange rate')).not.toBeInTheDocument();

      await user.click(screen.getByLabelText('Currency'));
      await user.click(await screen.findByRole('option', { name: 'GBP' }));
      await user.type(await screen.findByLabelText('Exchange rate'), '0.79');
      await user.click(screen.getByRole('button', { name: /Update bill/ }));

      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(onSubmit.mock.calls[0][0]).toMatchObject({ currency: 'GBP', exchangeRate: '0.79' });
    });

    it('sends no exchange rate when the field was never touched', async () => {
      const user = userEvent.setup();
      const onSubmit = vi.fn();
      renderWithProviders(<BillForm mode="edit" bill={bill()} onSubmit={onSubmit} />);
      await user.click(screen.getByRole('button', { name: /Update bill/ }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(onSubmit.mock.calls[0][0].currency).toBe('USD');
      expect(onSubmit.mock.calls[0][0]).not.toHaveProperty('exchangeRate');
    });
  });
});
