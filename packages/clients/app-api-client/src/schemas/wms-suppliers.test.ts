import { describe, expect, it } from 'vitest';
import { createWmsSupplierSchema, updateWmsSupplierSchema } from './wms-suppliers';

describe('supplier schemas', () => {
  it('add nothing to an edit that it did not mention', () => {
    expect(updateWmsSupplierSchema.parse({ email: 'a@b.example' })).toEqual({ email: 'a@b.example' });
  });

  it('leave the status and currency of a new supplier to the server', () => {
    expect(createWmsSupplierSchema.parse({ name: 'Jansen' })).toEqual({ name: 'Jansen' });
  });

  it('take null for no email address and no lead time', () => {
    const cleared = { email: null, defaultLeadTimeDays: null };
    expect(updateWmsSupplierSchema.parse(cleared)).toEqual(cleared);
  });
});
