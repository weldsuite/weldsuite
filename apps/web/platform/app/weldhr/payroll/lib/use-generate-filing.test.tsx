import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { render, renderHook, screen } from '@testing-library/react';
import { ApiError } from '@weldsuite/api-client';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import type { HrPayrollFiling, HrPayrollIssue } from '@weldsuite/app-api-client/domains/weldhr-payroll';
import { useGenerateFiling } from './use-generate-filing';

const mocks = vi.hoisted(() => ({ mutateAsync: vi.fn(), success: vi.fn(), error: vi.fn() }));

vi.mock('@/hooks/queries/use-weldhr-payroll-queries', () => ({
  useGenerateHrPayrollFiling: () => ({ mutateAsync: mocks.mutateAsync }),
}));
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }));

const t = en.weldhr.payroll;
const filing = { id: 'hrpf_1', country: 'NL' } as HrPayrollFiling;

function refusal(issues: HrPayrollIssue[]) {
  return new ApiError('The loonaangifte has errors and was not stored', 422, {
    error: { code: 'FILING_INVALID', message: 'The loonaangifte has errors and was not stored', details: { issues } },
  });
}

async function generate() {
  const wrapper = ({ children }: { children: ReactNode }) => <I18nProvider initialLanguage="en">{children}</I18nProvider>;
  const { result } = renderHook(() => useGenerateFiling(), { wrapper });
  await result.current(filing);
}

/** The description of the one error toast, rendered. */
function renderErrorDescription() {
  expect(mocks.error).toHaveBeenCalledTimes(1);
  const [title, options] = mocks.error.mock.calls[0] as [string, { description: ReactNode }];
  expect(title).toBe(t.filings.generateFailed);
  render(<>{options.description}</>);
}

describe('useGenerateFiling', () => {
  beforeEach(() => {
    mocks.mutateAsync.mockReset();
    mocks.success.mockReset();
    mocks.error.mockReset();
  });

  it('says so when the filing was generated', async () => {
    mocks.mutateAsync.mockResolvedValue({});
    await generate();
    expect(mocks.mutateAsync).toHaveBeenCalledWith('hrpf_1');
    expect(mocks.success).toHaveBeenCalledWith(t.filings.generated);
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it('lists what stopped a refused filing, translated and once each', async () => {
    mocks.mutateAsync.mockRejectedValue(
      refusal([
        { severity: 'error', code: 'employer_incomplete', params: { field: 'contactPhone' } },
        { severity: 'error', code: 'missing_software_relation_number' },
        { severity: 'error', code: 'missing_software_relation_number' },
      ]),
    );
    await generate();
    renderErrorDescription();
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      t.issues.employer_incomplete_contactPhone,
      t.issues.missing_software_relation_number,
    ]);
  });

  it('lists five issues, then how many more', async () => {
    const codes = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    mocks.mutateAsync.mockRejectedValue(refusal(codes.map((code) => ({ severity: 'error', code }))));
    await generate();
    renderErrorDescription();
    const items = screen.getAllByRole('listitem').map((item) => item.textContent);
    expect(items).toHaveLength(6);
    expect(items[5]).toBe(t.filings.moreErrors.replace('{count}', '2'));
  });

  it('says "1 more error" in the singular', async () => {
    const codes = ['a', 'b', 'c', 'd', 'e', 'f'];
    mocks.mutateAsync.mockRejectedValue(refusal(codes.map((code) => ({ severity: 'error', code }))));
    await generate();
    renderErrorDescription();
    expect(screen.getAllByRole('listitem').at(-1)?.textContent).toBe(t.filings.moreErrorsOne);
  });

  it('shows the error itself when it names no issues', async () => {
    mocks.mutateAsync.mockRejectedValue(new ApiError('Filing not found', 404, { error: { code: 'NOT_FOUND', message: 'Filing not found' } }));
    await generate();
    expect(mocks.error).toHaveBeenCalledWith('Filing not found');
  });
});
