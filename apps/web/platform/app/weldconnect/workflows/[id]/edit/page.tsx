
import type { ComponentProps } from 'react';
import { Link, useParams } from '@/lib/router';
import { ConnectWorkflowEditorSkeleton } from '@/app/weldconnect/skeletons';
import { Button } from '@weldsuite/ui/components/button';
import { useWorkflowEditorData } from '@/hooks/use-workflow-editor-data';
import { WorkflowEditorClient, WorkflowEditorShell } from '@/components/workflow-editor';
import type { WorkflowEditorShellProps } from '@/components/workflow-editor/workflow-editor-shell';
import { EditorWizardNav } from '@/components/editor-wizard-nav';
import { AlertTriangle, GitPullRequest, History, RotateCw, Settings } from 'lucide-react';
import { useUser } from '@/lib/auth';
import { useI18n } from '@/lib/i18n/provider';
import {
  WELDCONNECT_ACTION_TYPES,
  WELDCONNECT_SCHEDULE_TYPES,
  WELDCONNECT_TRIGGER_TYPES,
} from '@/app/weldconnect/mvp';
import { getRecordFields } from '@/app/weldconnect/record-fields';

// The engine's template resolver has no `env` root, so `{{env.NODE_ENV}}`
// always rendered empty; keep the picker from offering it.
const EXCLUDED_VARIABLE_GROUPS = ['env'];

type ShellRenderProps = Parameters<WorkflowEditorShellProps['nav']>[0];
type WizardTabs = ComponentProps<typeof EditorWizardNav>['tabs'];
type EditorData = Omit<
  ComponentProps<typeof WorkflowEditorClient>,
  | 'hideNavTabs'
  | 'actionsPortalRef'
  | 'onDirtyChange'
  | 'allowedTriggerTypes'
  | 'allowedScheduleTypes'
  | 'allowedActionIds'
  | 'blockUnsupported'
  | 'hideAiAndResources'
  | 'showStatus'
  | 'resolveRecordFields'
  | 'flagUnknownVariables'
  | 'excludeVariableGroups'
>;

// Render-prop factories live at module level (not inside the page component) so
// no component definitions are re-created inside WorkflowEditPage's render.
function createWizardNavRenderer(tabs: WizardTabs) {
  return function renderWizardNav({ onBeforeNavigate, actionsRef }: ShellRenderProps) {
    return (
      <EditorWizardNav
        tabs={tabs}
        currentStep={1}
        onBeforeNavigate={onBeforeNavigate}
        rightContent={<div ref={actionsRef} className="flex items-center gap-1 md:gap-2" />}
      />
    );
  };
}

function createEditorRenderer(data: EditorData) {
  return function renderEditor({ actionsRef, setDirty }: ShellRenderProps) {
    return (
      <WorkflowEditorClient
        // The editor copies the workflow into its own state, so going straight
        // from one workflow to another has to start a new editor.
        key={data.workflow.id}
        {...data}
        hideNavTabs
        actionsPortalRef={actionsRef}
        onDirtyChange={setDirty}
        allowedTriggerTypes={WELDCONNECT_TRIGGER_TYPES}
        allowedScheduleTypes={WELDCONNECT_SCHEDULE_TYPES}
        allowedActionIds={WELDCONNECT_ACTION_TYPES}
        blockUnsupported
        hideAiAndResources
        showStatus
        resolveRecordFields={getRecordFields}
        flagUnknownVariables
        excludeVariableGroups={EXCLUDED_VARIABLE_GROUPS}
      />
    );
  };
}

export default function WorkflowEditPage() {
  const { id } = useParams<{ id: string }>();
  const { t } = useI18n();
  const { user } = useUser();
  const tws = t.weldconnect.workflowSettings;
  const te = t.weldconnect.workflowEditError;

  const {
    workflow,
    actionTypes,
    triggerTypes,
    entityEvents,
    emailAccounts,
    workspaceMembers,
    workflowVariables,
    workflowsForChaining,
    webhookData,
    isLoading,
    isError: isWorkflowError,
    isNotFound,
    refetch,
  } = useWorkflowEditorData(id);

  if (isLoading) {
    return <ConnectWorkflowEditorSkeleton />;
  }

  // A request failure (e.g. a workflow fetch that fired before Clerk finished
  // bootstrapping the token on a hard refresh) shows a retry state instead of
  // throwing notFound() into the message-less root error boundary. A genuine
  // "not found" (fetch succeeded, no workflow) shows its own message.
  if (isWorkflowError || isNotFound || !workflow) {
    const notFoundCase = isNotFound && !isWorkflowError;
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
        <AlertTriangle className="h-10 w-10 text-muted-foreground" />
        <div className="space-y-1">
          <h2 className="text-lg font-semibold">{notFoundCase ? te.notFoundTitle : te.title}</h2>
          <p className="max-w-md text-sm text-muted-foreground">
            {notFoundCase ? te.notFoundDescription : te.description}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {!notFoundCase && (
            <Button variant="default" size="sm" onClick={() => refetch()}>
              <RotateCw className="mr-1.5 h-4 w-4" />
              {te.retry}
            </Button>
          )}
          <Button variant="outline" size="sm" asChild>
            <Link href="/weldconnect/workflows">{te.back}</Link>
          </Button>
        </div>
      </div>
    );
  }

  const wizardTabs = [
    { label: tws.tabEditor, href: `/weldconnect/workflows/${id}/edit`, icon: GitPullRequest },
    { label: tws.tabExecutions, href: `/weldconnect/workflows/${id}/edit?panel=runs`, icon: History },
    { label: tws.tabSettings, href: `/weldconnect/workflows/${id}/settings`, icon: Settings },
  ];

  return (
    <WorkflowEditorShell
      nav={createWizardNavRenderer(wizardTabs)}
      editor={createEditorRenderer({
        workflow,
        actionTypes: actionTypes ?? [],
        triggerTypes: triggerTypes ?? [],
        entityEvents: entityEvents ?? [],
        emailAccounts,
        workspaceMembers,
        workflowVariables,
        workflowsForChaining,
        webhookData,
        parentLabel: t.weldconnect.breadcrumbs.connect,
        listLabel: t.weldconnect.breadcrumbs.workflows,
        testerEmail: user?.primaryEmailAddress?.emailAddress,
      })}
    />
  );
}
