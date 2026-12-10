import { describe, expect, it } from 'vitest';
import { ApiError } from '@weldsuite/api-client';
import { refusalIssues } from './refusal-issues';

describe('refusalIssues', () => {
  it('reads the errors a refused filing names', () => {
    const err = new ApiError('The loonaangifte has errors and was not stored', 422, {
      error: {
        code: 'FILING_INVALID',
        message: 'The loonaangifte has errors and was not stored',
        details: {
          issues: [
            { severity: 'error', code: 'employer_incomplete', params: { field: 'contactPhone' } },
            { severity: 'error', code: 'missing_software_relation_number' },
            { severity: 'warning', code: 'first_payslip', employeeId: 'emp_1' },
            { severity: 'error' },
          ],
        },
      },
    });
    expect(refusalIssues(err).map((issue) => issue.code)).toEqual(['employer_incomplete', 'missing_software_relation_number']);
  });

  it('is empty for a failure without issues', () => {
    expect(refusalIssues(new ApiError('Not found', 404, { error: { code: 'NOT_FOUND', message: 'Not found' } }))).toEqual([]);
    expect(refusalIssues(new Error('offline'))).toEqual([]);
  });
});
