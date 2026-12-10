import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import type { HrPayrollFiling } from '@weldsuite/app-api-client/domains/weldhr-payroll';
import { FilingSheet } from './filing-sheet';

const filing = (extra: Partial<HrPayrollFiling> = {}): HrPayrollFiling => ({
  id: 'hrpf_1',
  employerId: 'hrpe_1',
  employerName: 'WeldSuite',
  country: 'NL',
  kind: 'nl_loonaangifte',
  state: null,
  taxYear: 2026,
  period: 12,
  periodStart: '2026-12-01',
  periodEnd: '2026-12-31',
  dueDate: '2027-01-31',
  status: 'open',
  version: 1,
  summary: {},
  amountDue: '0.00',
  currency: 'EUR',
  issues: [],
  paymentReference: null,
  fileName: null,
  generatedAt: null,
  channel: null,
  externalReference: null,
  submittedAt: null,
  history: [],
  canSubmit: false,
  ...extra,
});

function renderSheet(value: HrPayrollFiling) {
  return render(
    <I18nProvider initialLanguage="en">
      <FilingSheet filing={value} onClose={() => undefined} />
    </I18nProvider>,
  );
}

describe('FilingSheet', () => {
  it('keeps the errors that stopped the last generation, translated', () => {
    renderSheet(
      filing({
        issues: [
          { severity: 'error', code: 'employer_incomplete', params: { field: 'contactPhone' } },
          { severity: 'error', code: 'missing_software_relation_number' },
        ],
      }),
    );
    expect(screen.getByText(en.weldhr.payroll.issuesPanel.title)).toBeInTheDocument();
    expect(screen.getByText(en.weldhr.payroll.issues.employer_incomplete_contactPhone)).toBeInTheDocument();
    expect(screen.getByText(en.weldhr.payroll.issues.missing_software_relation_number)).toBeInTheDocument();
  });

  it('shows no issues section for a filing without any', () => {
    renderSheet(filing());
    expect(screen.queryByText(en.weldhr.payroll.issuesPanel.title)).not.toBeInTheDocument();
  });
});
