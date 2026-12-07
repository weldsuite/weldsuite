import type { RegistrationProblem } from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { getTranslations } from '@/lib/i18n';

/** What the carrier's check found wrong with the step the person is on. */
export function ProblemList({ problems }: Readonly<{ problems: readonly RegistrationProblem[] | undefined }>) {
  const t = getTranslations('settings').phoneNumbers.newNumber.check;
  if (!problems || problems.length === 0) return null;
  return (
    <InfoBanner variant="danger" title={t.problemsHere}>
      <ul className="list-disc space-y-0.5 pl-4">
        {problems.map((problem) => (
          <li key={`${problem.field ?? ''}:${problem.message}`}>{problem.message}</li>
        ))}
      </ul>
    </InfoBanner>
  );
}
