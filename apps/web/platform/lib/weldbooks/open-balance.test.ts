import { describe, expect, it } from 'vitest';
import { openBalance } from './open-balance';

describe('openBalance', () => {
  it('is what is left to pay', () => {
    expect(openBalance({ status: 'sent', balanceDue: '121.00' })).toBe('121.00');
    expect(openBalance({ status: 'draft', balanceDue: null })).toBe('0');
  });

  it('is nothing on a cancelled document that still has a stored balance', () => {
    expect(openBalance({ status: 'cancelled', balanceDue: '121.00' })).toBe('0');
  });
});
