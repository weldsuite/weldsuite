import { describe, expect, it } from 'vitest';
import { payslipYtdRows } from './ytd';

describe('payslipYtdRows', () => {
  it('shows the totals people read, in payslip order, and leaves out counters', () => {
    const rows = payslipYtdRows({
      'nl.net': 318_133,
      'nl.aof_cum_base': 400_000,
      'nl.aof_premium': 30_000,
      'nl.gross': 400_000,
      'nl.hours_paid_x100': 17_333,
      'nl.wage_tax': 81_867,
      'nl.labour_credit': 0,
    });
    expect(rows.map((row) => row.key)).toEqual(['nl.gross', 'nl.wage_tax', 'nl.net', 'nl.aof_premium']);
  });

  it('puts the state totals after the federal taxes', () => {
    const rows = payslipYtdRows({
      'us.net': 500_000,
      'us.state.NY.tax': 20_000,
      'us.fit': 60_000,
      'us.state.CA.wages': 700_000,
      'us.state.CA.sui_wages': 700_000,
      'us.ss_employer': 43_400,
    });
    expect(rows.map((row) => row.key)).toEqual(['us.fit', 'us.state.CA.wages', 'us.state.NY.tax', 'us.net', 'us.ss_employer']);
    expect(rows[1].state).toEqual({ code: 'CA', name: 'wages' });
  });
});
