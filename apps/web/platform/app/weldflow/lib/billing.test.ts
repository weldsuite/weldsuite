import { describe, expect, it } from 'vitest';
import { billingUpdate, rateIsInvalid } from './billing';

describe('the billing settings of a project', () => {
  it('takes a rate with a point or a comma, or none', () => {
    for (const rate of ['', ' ', '95', '95.50', '95,5']) expect(rateIsInvalid(rate)).toBe(false);
    for (const rate of ['x', '-5', '95.555', '1.000,00']) expect(rateIsInvalid(rate)).toBe(true);
  });

  it('leaves an unchanged customer out, and clears the older contact link when it changes', () => {
    expect(billingUpdate({ customerId: 'c1', isBillable: true, hourlyRate: '95,5' }, 'c1')).toEqual({ isBillable: true, hourlyRate: '95.5' });
    expect(billingUpdate({ customerId: 'c2', isBillable: false, hourlyRate: '' }, 'c1')).toEqual({
      isBillable: false,
      hourlyRate: null,
      customerId: 'c2',
      counterpartyId: null,
    });
    expect(billingUpdate({ customerId: null, isBillable: true, hourlyRate: '' }, 'c1')).toMatchObject({ customerId: null, counterpartyId: null });
  });
});
