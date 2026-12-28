
import { useState, type ComponentProps } from 'react';
import { useParams, useRouter, Link } from '@/lib/router';
import { SequenceEditorWrapper } from './sequence-editor-wrapper';
import { useWorkflowEditorData } from '@/hooks/use-workflow-editor-data';
import { useSequence } from '@/hooks/queries/use-sequences-queries';
import { SequenceWizardNav } from './components/sequence-wizard-nav';
import { SequenceRunButtons, useSequenceRunActions, type SequenceRunActions } from './components/sequence-run-actions';
import { getLaunchReadiness, type LaunchReadiness } from './components/launch-readiness';
import { WorkflowEditorShell } from '@/components/workflow-editor';
import type { WorkflowEditorShellProps } from '@/components/workflow-editor/workflow-editor-shell';
import { ListLoadError } from '@/app/weldcrm/components/list-load-error';
import { isNotFoundError } from '@/lib/api/is-not-found';
import { CrmSequenceEditorSkeleton } from '@/app/weldcrm/skeletons';
import { Button } from '@weldsuite/ui/components/button';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { CheckCircle2, XCircle } from 'lucide-react';
import { getTranslations } from '@/lib/i18n';
import { getLocale } from '@weldsuite/i18n';
import { useTranslations } from '@weldsuite/i18n/client';

// One shared empty array: `x || []` built a new array on every render, which
// the editor's canvas effects saw as changed props (React #185 loop).
const EMPTY_LIST: never[] = [];

type ShellRenderProps = Parameters<WorkflowEditorShellProps['nav']>[0];

function getEnrolledLabel(enrolledCount: number): string {
  const t = getTranslations('crm');
  const template =
    new Intl.PluralRules(getLocale()).select(enrolledCount) === 'one' ? t.sequenceEditorPage.personEnrolled : t.sequenceEditorPage.peopleEnrolled;
  return template.replace('{count}', String(enrolledCount));
}

function ChecklistIcon({ done }: Readonly<{ done: boolean }>) {
  return done ? (
    <CheckCircle2 className="h-4 w-4 text-green-500 flex-shrink-0" />
  ) : (
    <XCircle className="h-4 w-4 text-muted-foreground flex-shrink-0" />
  );
}

interface LaunchPopoverProps {
  sequenceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isPending: boolean;
  readiness: LaunchReadiness;
  enrolledCount: number;
  onLaunch: () => void;
}

function stepsSetUpLabel(readiness: LaunchReadiness): string {
  const t = getTranslations('crm');
  if (readiness.allStepsSetUp) return t.sequenceEditorPage.stepsSetUp;
  return readiness.firstIncompleteStepName
    ? t.sequenceEditorPage.stepsNeedSetup.replace('{step}', readiness.firstIncompleteStepName)
    : t.sequenceEditorPage.stepsNeedSetupGeneric;
}

function LaunchPopover({
  sequenceId,
  open,
  onOpenChange,
  isPending,
  readiness,
  enrolledCount,
  onLaunch,
}: Readonly<LaunchPopoverProps>) {
  const t = getTranslations('crm');
  const { hasSteps, hasPeople, isReady } = readiness;
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button size="sm" disabled={isPending}>
          {isPending ? t.sequenceEditorPage.buttonLaunching : t.sequenceEditorPage.buttonLaunch}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-0">
        <div className="p-4 space-y-3">
          <p className="text-sm font-medium">{t.sequenceEditorPage.launchChecklist}</p>
          <div className="space-y-2">
            <div className="flex items-center gap-2.5">
              <ChecklistIcon done={hasSteps} />
              <span className="text-sm text-muted-foreground">
                {hasSteps ? t.sequenceEditorPage.stepsAdded : t.sequenceEditorPage.stepsRequired}
              </span>
            </div>
            {hasSteps && (
              <div className="flex items-center gap-2.5">
                <ChecklistIcon done={readiness.allStepsSetUp} />
                <span className="text-sm text-muted-foreground">{stepsSetUpLabel(readiness)}</span>
              </div>
            )}
            <div className="flex items-center gap-2.5">
              <ChecklistIcon done={hasPeople} />
              <span className="text-sm text-muted-foreground">
                {hasPeople ? getEnrolledLabel(enrolledCount) : t.sequenceEditorPage.enrollPeople}
              </span>
              {!hasPeople && (
                <Link
                  href={`/weldcrm/sequences/${sequenceId}/people`}
                  className="text-xs text-muted-foreground hover:text-foreground ml-auto px-1.5 py-0.5 rounded-md hover:bg-muted transition-colors"
                  onClick={() => onOpenChange(false)}
                >
                  {t.sequenceEditorPage.addLink}
                </Link>
              )}
            </div>
          </div>
        </div>
        <div className="border-t px-4 py-3">
          <Button
            size="sm"
            className="w-full"
            disabled={!isReady || isPending}
            onClick={onLaunch}
          >
            {isPending ? t.sequenceEditorPage.buttonLaunching : t.sequenceEditorPage.buttonLaunchSequence}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

interface SequenceNavConfig {
  sequenceId: string;
  sequenceName: string;
  isDraft: boolean;
  isActive: boolean;
  isPaused: boolean;
  launchOpen: boolean;
  setLaunchOpen: (open: boolean) => void;
  isLaunchPending: boolean;
  readiness: LaunchReadiness;
  enrolledCount: number;
  onLaunch: () => void;
  runActions: SequenceRunActions;
}

/** The run state the Pause / Resume buttons act on. */
function navRunStatus(config: SequenceNavConfig): 'active' | 'paused' | 'draft' {
  if (config.isActive) return 'active';
  if (config.isPaused) return 'paused';
  return 'draft';
}

function renderSequenceNav(config: SequenceNavConfig, { onBeforeNavigate, actionsRef }: ShellRenderProps) {
  return (
    <SequenceWizardNav
      sequenceId={config.sequenceId}
      sequenceName={config.sequenceName}
      currentStep={1}
      isDraft={config.isDraft}
      onBeforeNavigate={onBeforeNavigate}
      rightContent={
        <div className="flex items-center gap-1 md:gap-2">
          <div ref={actionsRef} className="flex items-center gap-1 md:gap-2" />
          {config.isDraft && (
            <LaunchPopover
              sequenceId={config.sequenceId}
              open={config.launchOpen}
              onOpenChange={config.setLaunchOpen}
              isPending={config.isLaunchPending}
              readiness={config.readiness}
              enrolledCount={config.enrolledCount}
              onLaunch={config.onLaunch}
            />
          )}
          <SequenceRunButtons
            status={navRunStatus(config)}
            actions={config.runActions}
          />
        </div>
      }
    />
  );
}

type SequenceEditorConfig = Omit<
  ComponentProps<typeof SequenceEditorWrapper>,
  'onDirtyChange' | 'actionsPortalRef'
>;

function renderSequenceEditor(config: SequenceEditorConfig, { actionsRef, setDirty }: ShellRenderProps) {
  return <SequenceEditorWrapper {...config} onDirtyChange={setDirty} actionsPortalRef={actionsRef} />;
}

export default function SequenceEditorPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const t = getTranslations('crm');
  const st = useTranslations();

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
    isFetching: isWorkflowFetching,
    error: workflowError,
    refetch: refetchWorkflow,
  } = useWorkflowEditorData(id);
  const { data: sequenceResp } = useSequence(id);
  const runActions = useSequenceRunActions(id);
  const [launchOpen, setLaunchOpen] = useState(false);

  // Never show "not found" while the sequence is still on its way: the route
  // param can be empty for a render and the workflow query is disabled (and so
  // not "loading") until it arrives.
  if (isLoading || !id || (!workflow && !isWorkflowError && isWorkflowFetching)) {
    return <CrmSequenceEditorSkeleton />;
  }

  if (isWorkflowError && !workflow && !isNotFoundError(workflowError)) {
    return <ListLoadError onRetry={() => void refetchWorkflow()} />;
  }

  if (!workflow) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-center space-y-2">
          <p className="text-muted-foreground">{t.sequenceEditorPage.notFound}</p>
        </div>
      </div>
    );
  }

  const isDraft = workflow.status === 'draft';
  const isActive = workflow.status === 'active';
  const isPaused = workflow.status === 'paused';
  const sequence = sequenceResp?.data;
  const enrolledCount = sequence?.enrolledCount || 0;

  // The same required-field rules as the canvas's "Setup required" badge.
  const readiness = getLaunchReadiness(Array.isArray(workflow.steps) ? workflow.steps : EMPTY_LIST, enrolledCount);

  const handleLaunch = async () => {
    if (!readiness.isReady) return;
    setLaunchOpen(false);
    const activated = await runActions.launch();
    if (activated !== null) router.push(`/weldcrm/sequences/${id}/people`);
  };

  const navConfig: SequenceNavConfig = {
    sequenceId: id,
    sequenceName: workflow.name,
    isDraft,
    isActive,
    isPaused,
    launchOpen,
    setLaunchOpen,
    isLaunchPending: runActions.isLaunching,
    readiness,
    enrolledCount,
    onLaunch: handleLaunch,
    runActions,
  };

  const editorConfig: SequenceEditorConfig = {
    sequenceId: id,
    isDraft,
    workflow,
    actionTypes: actionTypes || EMPTY_LIST,
    triggerTypes: triggerTypes || EMPTY_LIST,
    entityEvents: entityEvents || EMPTY_LIST,
    emailAccounts: emailAccounts || EMPTY_LIST,
    workspaceMembers: workspaceMembers || EMPTY_LIST,
    workflowVariables: workflowVariables || EMPTY_LIST,
    workflowsForChaining: workflowsForChaining || EMPTY_LIST,
    webhookData: webhookData || null,
    basePath: '/weldcrm/sequences',
    parentLabel: st('sweep.weldcrm.sequences.parentLabel'),
    parentHref: '/weldcrm',
    listLabel: st('sweep.weldcrm.sequences.listLabel'),
    allowedActionIds: ['send_email', 'delay', 'condition'],
  };

  return (
    <WorkflowEditorShell
      nav={(renderProps) => renderSequenceNav(navConfig, renderProps)}
      editor={(renderProps) => renderSequenceEditor(editorConfig, renderProps)}
    />
  );
}
