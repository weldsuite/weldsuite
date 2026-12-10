import { describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { renderHook } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import { humanizeKey } from './format';
import { usePayrollLabels } from './use-payroll-labels';

const t = en.weldhr.payroll;

function labels() {
  const wrapper = ({ children }: { children: ReactNode }) => <I18nProvider initialLanguage="en">{children}</I18nProvider>;
  return renderHook(() => usePayrollLabels(), { wrapper }).result.current;
}

describe('usePayrollLabels', () => {
  describe('issue', () => {
    it('uses the message for the reason an issue gives', () => {
      expect(labels().issue({ severity: 'warning', code: 'anonymous_rate', params: { reason: 'id_not_verified' } })).toBe(
        t.issues.anonymous_rate_id_not_verified,
      );
    });

    it("falls back to the code's message for a reason without one", () => {
      expect(labels().issue({ severity: 'warning', code: 'anonymous_rate', params: { reason: 'no_bsn' } })).toBe(t.issues.anonymous_rate);
    });

    it('uses the message for the field an issue names', () => {
      expect(labels().issue({ severity: 'error', code: 'employer_incomplete', params: { field: 'contactPhone' } })).toBe(
        t.issues.employer_incomplete_contactPhone,
      );
    });

    it('names an unknown code', () => {
      expect(labels().issue({ severity: 'error', code: 'not_a_code' })).toBe(t.issues.unknown.replace('{code}', 'not_a_code'));
    });
  });

  describe('ytd', () => {
    it('labels a Dutch total', () => {
      expect(labels().ytd({ key: 'nl.gross', cents: 400_000 })).toBe(t.payslip.ytdLabels.nl.gross);
    });

    it('names the state of a state total', () => {
      expect(labels().ytd({ key: 'us.state.CA.wages', cents: 100, state: { code: 'CA', name: 'wages' } })).toBe(
        t.payslip.ytdLabels.us.state.wages.replace('{state}', 'California'),
      );
      expect(labels().ytd({ key: 'us.state.ZZ.tax', cents: 100, state: { code: 'ZZ', name: 'tax' } })).toBe(
        t.payslip.ytdLabels.us.state.tax.replace('{state}', 'ZZ'),
      );
    });

    it('humanises a key without a label', () => {
      expect(labels().ytd({ key: 'nl.new_total', cents: 100 })).toBe(humanizeKey('nl.new_total'));
    });
  });
});
