
import { useParams } from '@/lib/router';
import { useTranslations } from '@weldsuite/i18n/client';
import { WorkflowSettingsContent } from '@/app/weldconnect/workflows/[id]/settings/page';
import { useSequence } from '@/hooks/queries/use-sequences-queries';
import { SequenceWizardNav } from '../components/sequence-wizard-nav';
import { CrmSequenceSettingsSkeleton } from '@/app/weldcrm/skeletons';

export default function SequenceSettingsPage() {
  const params = useParams();
  const workflowId = params.id as string;
  const t = useTranslations();
  const { data: sequenceResp, isLoading } = useSequence(workflowId);

  if (isLoading || !sequenceResp?.data) {
    return <CrmSequenceSettingsSkeleton />;
  }

  const sequence = sequenceResp.data;
  const isDraft = sequence.status === 'draft';

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <SequenceWizardNav
        sequenceId={workflowId}
        sequenceName={sequence.name}
        currentStep={3}
        isDraft={isDraft}
      />
      <div className="flex-1 overflow-auto">
        <WorkflowSettingsContent
          workflowId={workflowId}
          basePath="/weldcrm/sequences"
          editorHref={`/weldcrm/sequences/${workflowId}`}
          hideHeader
          hideQuotas
          hideConcurrency
          notificationLabels={{
            onError: t('crm.sequenceSettings.notifyOnErrorLabel'),
            onComplete: t('crm.sequenceSettings.notifyOnCompleteLabel'),
          }}
        />
      </div>
    </div>
  );
}
