import { describe, expect, it } from 'vitest';
import { toPostalAddressFormValue } from '@/components/address/postal-address';
import { buildBillPayload } from '@/app/weldbooks/bills/components/bill-payload';
import { buildRecurringPayload } from '@/app/weldbooks/recurring/components/recurring-payload';
import { buildInvoicePayload } from './invoice-payload';

const address = toPostalAddressFormValue(null);
const line = { description: 'Advies', quantity: 1, unitPrice: 100, taxRateId: 'percentage:21' };
const dates = { contactId: 'con_1', issueDate: '2026-10-01', dueDate: '2026-10-31' };

describe('texts that were emptied in a form', () => {
  it('are cleared on an invoice that is edited, and left out of a new one', () => {
    const form = { ...dates, reference: '', notes: '', internalNotes: '', billingAddress: address, shipToDifferent: false, shippingAddress: address, items: [line] };
    const edit = buildInvoicePayload(form, { mode: 'edit', kind: 'invoice', salesTax: false });
    expect(edit).toMatchObject({ reference: '', notes: '', internalNotes: '' });
    expect(edit.items).toMatchObject([{ taxRateId: null, taxRate: '21' }]);
    expect(buildInvoicePayload(form, { mode: 'add', kind: 'invoice', salesTax: false }).notes).toBeUndefined();
  });

  it('are cleared on a bill that is edited', () => {
    const form = { ...dates, externalReference: '', notes: '', internalNotes: '', vendorAddress: address, deliveryDifferent: false, deliveryAddress: address, items: [line] };
    const edit = buildBillPayload(form, { mode: 'edit', salesTax: false, form1099: false });
    expect(edit).toMatchObject({ externalReference: '', notes: '', internalNotes: '', items: [{ taxRateId: null, taxRate: '21' }] });
    expect(buildBillPayload(form, { mode: 'add', salesTax: false, form1099: false }).notes).toBeUndefined();
  });

  it('take the name and the end date off a recurring invoice', () => {
    const form = {
      name: '', contactId: 'con_1', frequency: 'monthly', nextIssueDate: '2026-11-01', endDate: '', autoFinalize: false, autoSend: false,
      paymentTermsDays: '30', shipFromDifferent: false, shipFromAddress: address, items: [line],
    } as unknown as Parameters<typeof buildRecurringPayload>[0];
    expect(buildRecurringPayload(form, { mode: 'edit', salesTax: false })).toMatchObject({ name: null, endDate: null });
    expect(buildRecurringPayload(form, { mode: 'add', salesTax: false }).endDate).toBeUndefined();
  });
});
