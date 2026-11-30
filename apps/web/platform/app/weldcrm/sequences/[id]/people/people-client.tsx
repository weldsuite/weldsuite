
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { SequenceWizardNav } from '../components/sequence-wizard-nav';
import { PeopleTab } from '../components/people-tab';
import { SequenceRunButtons, useSequenceRunActions } from '../components/sequence-run-actions';
import type { SequenceDetail } from '@/lib/api/domains/weldcrm';
import { getTranslations } from '@/lib/i18n';

interface SequencePeopleClientProps {
  sequence: SequenceDetail;
}

export function SequencePeopleClient({ sequence }: Readonly<SequencePeopleClientProps>) {
  const t = getTranslations('crm');
  const runActions = useSequenceRunActions(sequence.id);
  useBreadcrumbs([
    { label: t.sequences.breadcrumbCRM, href: '/weldcrm' },
    { label: t.sequences.breadcrumbSequences, href: '/weldcrm/sequences' },
    { label: sequence.name },
  ]);

  const isDraft = sequence.status === 'draft';

  return (
    <div className="h-full flex flex-col bg-background overflow-hidden">
      <SequenceWizardNav
        sequenceId={sequence.id}
        sequenceName={sequence.name}
        currentStep={2}
        isDraft={isDraft}
        rightContent={<SequenceRunButtons status={sequence.status} actions={runActions} />}
      />

      {/* People Table */}
      <div className="flex-1 overflow-hidden">
        <PeopleTab
          sequenceId={sequence.id}
          sequenceStatus={sequence.status}
          steps={sequence.steps}
        />
      </div>
    </div>
  );
}
