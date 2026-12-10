import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { HrMyPayrollDetails, HrMyPayslip } from '@weldsuite/app-api-client/domains/weldhr-payroll';
import { useMyPayroll } from './my-payroll';

interface QueryState<T> {
  data: T | undefined;
  isLoading: boolean;
}

const enabledFlags = vi.hoisted(() => ({ details: [] as boolean[], payslips: [] as boolean[] }));
let details: QueryState<HrMyPayrollDetails>;
let payslips: QueryState<HrMyPayslip[]>;

vi.mock('@/hooks/queries/use-weldhr-payroll-queries', () => ({
  useMyPayrollDetails: ({ enabled }: { enabled: boolean }) => {
    enabledFlags.details.push(enabled);
    return details;
  },
  useMyPayslips: ({ enabled }: { enabled: boolean }) => {
    enabledFlags.payslips.push(enabled);
    return payslips;
  },
}));

const NOT_ON_PAYROLL: HrMyPayrollDetails = {
  country: null,
  employerName: null,
  paymentDetails: {
    hasNationalId: false,
    nationalIdMasked: null,
    dateOfBirth: null,
    bankAccountHolder: null,
    bankIbanMasked: null,
    bankBic: null,
    bankRoutingNumber: null,
    bankAccountNumberMasked: null,
    bankAccountType: null,
    homeAddress: null,
    idDocumentType: null,
    idDocumentExpiresOn: null,
    idVerifiedAt: null,
  },
  elections: [],
  requiredElections: [],
  missing: [],
};

const PAYSLIP: HrMyPayslip = {
  id: 'ps_1',
  number: '2026-10-001',
  employerName: 'Acme BV',
  currency: 'EUR',
  periodStart: '2026-10-01',
  periodEnd: '2026-10-31',
  payDate: '2026-10-25',
  grossPay: '3000.00',
  netPay: '2100.00',
  viewedAt: null,
};

describe('useMyPayroll', () => {
  beforeEach(() => {
    enabledFlags.details.length = 0;
    enabledFlags.payslips.length = 0;
    details = { data: NOT_ON_PAYROLL, isLoading: false };
    payslips = { data: [], isLoading: false };
  });

  it('shows My HR → Payroll to a member on payroll, with the details and forms still to do', () => {
    details = {
      data: {
        ...NOT_ON_PAYROLL,
        country: 'NL',
        employerName: 'Acme BV',
        requiredElections: [{ kind: 'nl_loonheffingskorting', state: null }],
        missing: ['nationalId', 'bankIban'],
      },
      isLoading: false,
    };

    const { result } = renderHook(() => useMyPayroll());

    expect(result.current).toEqual({ show: true, todo: 3, isLoading: false });
    expect(enabledFlags.details).toContain(true);
    expect(enabledFlags.payslips).toContain(true);
  });

  it('shows it to a former employee who only has payslips', () => {
    payslips = { data: [PAYSLIP], isLoading: false };

    const { result } = renderHook(() => useMyPayroll());

    expect(result.current.show).toBe(true);
    expect(result.current.todo).toBe(0);
  });

  it('hides it from a member who is not on payroll', () => {
    const { result } = renderHook(() => useMyPayroll());

    expect(result.current.show).toBe(false);
  });

  it('loads while either request is still out', () => {
    payslips = { data: undefined, isLoading: true };

    const { result } = renderHook(() => useMyPayroll());

    expect(result.current).toEqual({ show: false, todo: 0, isLoading: true });
  });

  it('sends nothing and shows nothing while disabled', () => {
    details = { data: undefined, isLoading: true };
    payslips = { data: [PAYSLIP], isLoading: false };

    const { result } = renderHook(() => useMyPayroll(false));

    expect(result.current).toEqual({ show: false, todo: 0, isLoading: false });
    expect(enabledFlags.details.every((enabled) => !enabled)).toBe(true);
    expect(enabledFlags.payslips.every((enabled) => !enabled)).toBe(true);
  });
});
