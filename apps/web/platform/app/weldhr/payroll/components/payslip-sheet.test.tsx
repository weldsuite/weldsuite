import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import type { HrPayslip } from '@weldsuite/app-api-client/domains/weldhr-payroll';
import { PayslipSheet } from './payslip-sheet';

const payslip: HrPayslip = {
  id: 'hrps_1',
  runId: 'hrpr_1',
  employeeId: 'emp_1',
  employeeName: 'Gert van den Berg',
  employerId: 'hrpe_1',
  employerName: 'WeldSuite',
  country: 'NL',
  currency: 'EUR',
  status: 'final',
  number: '2026-12-001',
  periodStart: '2026-12-01',
  periodEnd: '2026-12-31',
  payDate: '2026-12-24',
  taxYear: 2026,
  periodNumber: 12,
  grossPay: '4000.00',
  taxableWage: '4000.00',
  employeeTaxes: '818.67',
  employeeDeductions: '0.00',
  reimbursements: '0.00',
  netPay: '3181.33',
  employerTaxes: '685.20',
  employerCost: '4685.20',
  lines: [],
  // The engine's counters (`aof_cum_base`, `hours_paid_x100`) are not totals for people.
  ytd: { 'nl.gross': 400_000, 'nl.wage_tax': 81_867, 'nl.aof_cum_base': 400_000, 'nl.hours_paid_x100': 17_300 },
  issues: [],
  correctsPayslipId: null,
  createdAt: '2026-12-10T10:00:00Z',
};

vi.mock('@/hooks/queries/use-weldhr-payroll-queries', () => ({
  useHrPayslip: () => ({ data: payslip, isLoading: false, error: null }),
  useDownloadHrPayslipPdf: () => ({ mutate: vi.fn(), isPending: false }),
}));

const t = en.weldhr.payroll.payslip;

describe('PayslipSheet', () => {
  it('shows the year-to-date totals with their labels and leaves out the counters', () => {
    render(
      <I18nProvider initialLanguage="en">
        <PayslipSheet payslipId="hrps_1" onClose={() => undefined} />
      </I18nProvider>,
    );
    const ytd = screen.getByText(t.ytd).closest('details');
    expect(ytd).not.toBeNull();
    const labels = [...(ytd?.querySelectorAll('dt') ?? [])].map((term) => term.textContent);
    expect(labels).toEqual([t.ytdLabels.nl.gross, t.ytdLabels.nl.wage_tax]);
    expect(ytd?.textContent).not.toMatch(/cum base|hours paid/i);
  });
});
