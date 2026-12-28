
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ConnectListSkeleton } from '@/app/weldconnect/skeletons';
import { useWorkflows, type Workflow } from '@/hooks/queries/use-automation-queries';
import { useI18n } from '@/lib/i18n/provider';
import { WorkflowsClient } from './components/workflows-client';
import { SEQUENCE_WORKFLOW_TAG } from '../mvp';

function firstTriggerType(triggers: unknown[]): string | undefined {
  const first = triggers[0] as { type?: string } | undefined;
  return first?.type;
}

export default function WorkflowsPage() {
  const { t } = useI18n();
  // CRM sequences live in the same table; keep them out of WeldConnect's list.
  const { data: workflowsResult, isLoading: isWorkflowsLoading, isError, refetch } = useWorkflows({
    category: 'workflow',
    excludeTags: SEQUENCE_WORKFLOW_TAG,
    limit: 100,
  });

  if (isWorkflowsLoading) {
    return <ConnectListSkeleton />;
  }

  // An empty list would say that there is nothing; say that loading failed instead.
  if (isError && !workflowsResult) {
    return (
      <div className="p-4">
        <ErrorState onRetry={() => void refetch()} />
      </div>
    );
  }

  const workflows = workflowsResult?.data ?? [];

  // Map workflows to client format
  const mappedWorkflows = workflows.map((w: Workflow) => ({
    id: w.id,
    name: w.name,
    description: w.description,
    status: w.status as 'active' | 'paused' | 'draft' | 'archived',
    triggerType: firstTriggerType(w.triggers),
    stepsCount: w.steps?.length || 0,
    executionCount: w.executionCount || 0,
    successRate: w.executionCount && w.successCount
      ? (w.successCount / w.executionCount) * 100
      : undefined,
    lastExecutedAt: w.lastExecutedAt ? new Date(w.lastExecutedAt) : null,
    createdAt: new Date(w.createdAt),
    updatedAt: w.updatedAt ? new Date(w.updatedAt) : null,
  }));

  return (
    <WorkflowsClient
      initialWorkflows={mappedWorkflows}
      category="workflow"
      entityLabel={t.weldconnect.workflows.workflow}
      entityLabelPlural={t.weldconnect.workflows.title}
      parentLabel={t.weldconnect.breadcrumbs.connect}
    />
  );
}
