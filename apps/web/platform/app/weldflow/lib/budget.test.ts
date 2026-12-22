import { describe, expect, it } from 'vitest';
import { budgetErrors, budgetFieldValue, budgetLocks, budgetUpdate, newProjectBudget } from './budget';

const UNLOCKED = { amount: false, hours: false, currency: false };

describe('project budget form', () => {
  it('sends only what was filled in for a new project, the currency with an amount', () => {
    expect(newProjectBudget({ amount: '', hours: '', currency: 'USD' })).toEqual({});
    expect(newProjectBudget({ amount: ' 2500,5 ', hours: '', currency: 'USD' })).toEqual({ budgetedAmount: '2500.5', budgetCurrency: 'USD' });
    expect(newProjectBudget({ amount: '', hours: '80', currency: 'USD' })).toEqual({ budgetedHours: '80' });
  });

  it('flags text that is not an amount', () => {
    expect(budgetErrors({ amount: '-5', hours: '1.234', currency: 'EUR' })).toEqual({ amount: true, hours: true });
    expect(budgetErrors({ amount: '', hours: '12,5', currency: 'EUR' })).toEqual({ amount: false, hours: false });
  });

  it('clears an emptied field with null', () => {
    expect(budgetUpdate({ amount: '', hours: '10', currency: 'EUR' }, UNLOCKED)).toEqual({
      budgetedAmount: null,
      budgetedHours: '10',
      budgetCurrency: 'EUR',
    });
  });

  it('locks what the newest baseline agreed and leaves it out of the update', () => {
    const locks = budgetLocks([
      { version: 1, snapshot: { budgetedAmount: null } },
      { version: 2, snapshot: { budgetedAmount: '1000.00', budgetCurrency: 'EUR', budgetedHours: null } },
    ]);
    expect(locks).toEqual({ amount: true, hours: false, currency: true });
    expect(budgetUpdate({ amount: '9999', hours: '40', currency: 'USD' }, locks)).toEqual({ budgetedHours: '40' });
    expect(budgetLocks([])).toEqual(UNLOCKED);
  });

  it('shows a stored numeric without its trailing zeros', () => {
    expect(budgetFieldValue('25000.00')).toBe('25000');
    expect(budgetFieldValue(null)).toBe('');
  });
});
