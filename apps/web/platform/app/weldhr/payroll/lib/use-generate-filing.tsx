/**
 * Generating a filing, with its toasts. A filing that cannot be generated says
 * what to fix (`details.issues` of the 422/409 answer): the toast lists those
 * issues, translated, and the filing keeps them for its details sheet.
 */

import { toast } from 'sonner';
import { useTranslations } from '@weldsuite/i18n/client';
import type { HrPayrollFiling } from '@weldsuite/app-api-client/domains/weldhr-payroll';
import { useGenerateHrPayrollFiling } from '@/hooks/queries/use-weldhr-payroll-queries';
import { errorMessage } from '../../components/shared';
import { countryCurrency } from './format';
import { refusalIssues } from './refusal-issues';
import { usePayrollLabels } from './use-payroll-labels';

/** How many of a refused filing's issues the toast lists before "and N more". */
export const MAX_SHOWN_ISSUES = 5;

export function useGenerateFiling() {
  const t = useTranslations();
  const labels = usePayrollLabels();
  const generate = useGenerateHrPayrollFiling();

  return async function generateFiling(filing: HrPayrollFiling): Promise<void> {
    try {
      await generate.mutateAsync(filing.id);
      toast.success(t('weldhr.payroll.filings.generated'));
    } catch (err) {
      const failure = t('weldhr.payroll.filings.generateFailed');
      const messages = [...new Set(refusalIssues(err).map((issue) => labels.issue(issue, countryCurrency(filing.country))))];
      if (messages.length === 0) {
        toast.error(errorMessage(err, failure));
        return;
      }
      const shown = messages.slice(0, MAX_SHOWN_ISSUES);
      const more = messages.length - shown.length;
      toast.error(failure, {
        description: (
          <ul className="list-disc space-y-1 ps-4">
            {shown.map((message) => (
              <li key={message}>{message}</li>
            ))}
            {more > 0 && <li>{t(more === 1 ? 'weldhr.payroll.filings.moreErrorsOne' : 'weldhr.payroll.filings.moreErrors', { count: more })}</li>}
          </ul>
        ),
        duration: 15_000,
      });
    }
  };
}
