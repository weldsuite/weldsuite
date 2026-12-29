
import { LayoutTemplate } from 'lucide-react';
import { useParams } from '@/lib/router';
import { RecordLoadError } from '@/components/shared/record-load-error';
import { ConnectTemplateEditorSkeleton } from '@/app/weldconnect/skeletons';
import { useTemplate } from '@/hooks/queries/use-automation-queries';
import { useI18n } from '@/lib/i18n/provider';
import {
  useEmailAccounts,
  useEditorWorkspaceMembers,
} from '@/hooks/use-workflow-editor-data';
import { TemplateEditorClient, type RawTemplateTrigger, type RawTemplateStep } from './template-editor-client';

export default function TemplateEditPage() {
  const { t } = useI18n();
  const { id } = useParams<{ id: string }>();

  const { data: templateResult, isLoading: isTemplateLoading, error, refetch } = useTemplate(id);
  const { data: emailAccounts, isLoading: isEmailAccountsLoading } = useEmailAccounts();
  const { data: workspaceMembers, isLoading: isMembersLoading } = useEditorWorkspaceMembers();

  const isLoading = isTemplateLoading || isEmailAccountsLoading || isMembersLoading;

  if (isLoading) {
    return <ConnectTemplateEditorSkeleton />;
  }

  const template = templateResult?.data;

  if (!template) {
    return (
      <RecordLoadError
        error={error}
        icon={LayoutTemplate}
        notFound={t.weldconnect.templateEditorPage.templateNotFound}
        backHref="/weldconnect/templates"
        backLabel={t.weldconnect.templateEditorPage.back}
        onRetry={() => void refetch()}
      />
    );
  }

  return (
    <TemplateEditorClient
      template={{
        ...template,
        triggers: template.triggers as RawTemplateTrigger[],
        steps: template.steps as RawTemplateStep[],
      }}
      emailAccounts={emailAccounts}
      workspaceMembers={workspaceMembers}
    />
  );
}
