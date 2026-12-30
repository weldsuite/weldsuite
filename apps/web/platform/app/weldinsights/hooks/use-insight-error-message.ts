import { useCallback } from 'react';
import { isApiError } from '@weldsuite/api-client';
import { useI18n } from '@/lib/i18n/provider';
import { apiErrorCode } from '@/lib/partner/api-errors';

/** What to say when a change to a report failed: the plan, or why this person may not, before the general message. */
export function useInsightErrorMessage() {
  const { t } = useI18n();
  return useCallback(
    (error: unknown, fallback: string) => {
      console.error('WeldInsights: a change failed:', error);
      if (apiErrorCode(error) === 'PLAN_REQUIRED') return t.weldinsights.reports.planRequired;
      // Only who made the report, or an admin, may change it: the API says so.
      return isApiError(error) && error.status === 403 ? error.message : fallback;
    },
    [t],
  );
}
