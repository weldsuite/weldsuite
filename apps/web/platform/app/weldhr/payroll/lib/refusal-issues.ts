import { isApiError } from '@weldsuite/api-client';
import type { HrPayrollIssue } from '@weldsuite/app-api-client/domains/weldhr-payroll';

function isIssue(value: unknown): value is HrPayrollIssue {
  if (typeof value !== 'object' || value === null) return false;
  const { code, severity } = value as { code?: unknown; severity?: unknown };
  return typeof code === 'string' && (severity === 'error' || severity === 'warning');
}

/**
 * The errors a refused payroll request names in `error.details.issues`: a
 * filing that could not be generated (`FILING_INVALID`, `EMPLOYER_INCOMPLETE`)
 * says what to fix there. Empty for any other failure.
 */
export function refusalIssues(err: unknown): HrPayrollIssue[] {
  if (!isApiError(err)) return [];
  const issues = (err.body as { error?: { details?: { issues?: unknown } } } | undefined)?.error?.details?.issues;
  if (!Array.isArray(issues)) return [];
  return issues.filter(isIssue).filter((issue) => issue.severity === 'error');
}
