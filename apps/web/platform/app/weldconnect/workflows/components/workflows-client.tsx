
import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { useCreateIntent } from '@/hooks/use-create-intent';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { Link, useRouter } from '@/lib/router';
import { useI18n } from '@/lib/i18n/provider';
import { useTranslations } from '@weldsuite/i18n/client';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { Input } from '@weldsuite/ui/components/input';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Label } from '@weldsuite/ui/components/label';
import {
  Play,
  Pause,
  Edit,
  Trash2,
  Copy,
  RotateCcw,
  PencilLine,
} from 'lucide-react';
import { DropdownMenuItem, DropdownMenuSeparator } from '@weldsuite/ui/components/dropdown-menu';
import {
  ConnectListRow,
  ConnectRowCell,
  ConnectRowMenu,
  DESTRUCTIVE_MENU_ITEM,
  RowDate,
  RowTitle,
  StatusChip,
  type ChipTone,
} from '../../components/connect-list-row';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { useDeleteWorkflow, useUpdateWorkflow, useUpdateWorkflowStatus, useDuplicateWorkflow, useCreateWorkflow } from '@/hooks/queries/use-automation-queries';
import { EntityList, EmptyStateIllustration, type HeaderColumn, type FilterConfig, type GroupConfig, type ActiveFilter } from '@/components/entity-list';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { planLimitMessage } from '@/lib/api/plan-limit';
import { getWorkflowIssueCodes, isUnsupportedWorkflowError } from '../../mvp';
import { getTriggerLabel } from '../../trigger-labels';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { useShiftRangeSelect, type ShiftRangeCheckboxProps } from '@/hooks/use-shift-range-select';
import { withRangeSelected } from '@/lib/range-selection';
import { plural } from '@weldsuite/i18n/plural';
import { getLocale } from '@weldsuite/i18n';

/** Shared by the header and the rows; only the name shrinks, or the two stop lining up. A phone keeps the columns that tell the records apart. */
const COLUMN_WIDTHS = {
  name: 'flex-1 min-w-0 md:min-w-[100px]',
  trigger: 'w-[150px] shrink-0 max-md:hidden @max-[500px]/workflows:hidden',
  status: 'w-[110px] shrink-0',
  lastModified: 'w-[120px] shrink-0 max-md:hidden @max-[700px]/workflows:hidden',
} as const;

interface Workflow {
  id: string;
  name: string;
  description: string | null;
  status: 'active' | 'paused' | 'draft' | 'archived';
  triggerType?: string;
  stepsCount?: number;
  executionCount: number;
  successRate?: number;
  lastExecutedAt: Date | null;
  createdAt: Date;
  updatedAt?: Date | null;
}

interface CreateTriggerOption {
  id: string;
  label: string;
  description?: string;
  icon: React.ElementType;
  entityType: string;
  eventType: string;
  category?: string;
}

interface CreateTriggerCategory {
  id: string;
  label: string;
}

interface WorkflowsClientProps {
  initialWorkflows: Workflow[];
  basePath?: string;
  apiBasePath?: string;
  entityLabel?: string;
  entityLabelPlural?: string;
  parentLabel?: string;
  parentHref?: string;
  showTemplatesButton?: boolean;
  showResetDefaults?: boolean;
  onSeedDefaults?: () => void;
  onResetDefaults?: () => void;
  isResetting?: boolean;
  category?: 'workflow' | 'sequence';
  onNewFromTemplate?: () => void;
  /** Override default status-based groups with custom trigger-based groups */
  triggerGroups?: GroupConfig<Workflow>[];
  /** Override default trigger filter options */
  triggerFilterOptions?: Array<{ value: string; label: string }>;
  /** Custom label function for trigger badge display */
  triggerLabelFn?: (triggerType: string) => string;
  /** When provided, the create dialog requires selecting a trigger before creating */
  createTriggerOptions?: CreateTriggerOption[];
  /** Optional categories to group trigger options */
  createTriggerCategories?: CreateTriggerCategory[];
  /** Map of trigger keys already taken by active workflows (key → workflow name) */
  takenTriggers?: Map<string, string>;
}

// Trigger type → shared-component color variant. Labels are resolved from
// i18n inside the component (see `triggerLabels`).
const triggerTones: Record<string, ChipTone> = {
  manual: 'gray',
  schedule: 'blue',
  webhook: 'purple',
  entity_event: 'indigo',
};

interface WorkflowRowAction {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  onSelect: () => void;
  separatorBefore?: boolean;
  destructive?: boolean;
  hidden?: boolean;
}

/**
 * One workflow row, in the WeldFlow task-row style: selection checkbox, a
 * single-line title, a trigger chip, a status chip, a mono date and a hover
 * three-dot menu, at the task row's fixed 53px height.
 */
function WorkflowRow({
  name,
  triggerLabel,
  triggerTone,
  status,
  statusLabel,
  lastModified,
  selected,
  selectLabel,
  onSelectChange,
  checkboxProps,
  onOpen,
  actions,
  actionsLabel,
}: Readonly<{
  name: string;
  triggerLabel: string;
  triggerTone: ChipTone;
  status: string;
  statusLabel: string;
  lastModified: string;
  selected: boolean;
  selectLabel: string;
  onSelectChange: (checked: boolean) => void;
  /** Shift-click range selection on the row's checkbox. */
  checkboxProps: ShiftRangeCheckboxProps;
  onOpen: () => void;
  actions: WorkflowRowAction[];
  actionsLabel: string;
}>) {
  return (
    <ConnectListRow
      label={name}
      onOpen={onOpen}
      selected={selected}
      menu={
        <ConnectRowMenu label={actionsLabel}>
          {actions.map((action) => {
            const Icon = action.icon;
            return (
              <React.Fragment key={action.id}>
                {action.separatorBefore && <DropdownMenuSeparator />}
                <DropdownMenuItem onClick={action.onSelect} className={cn(action.destructive && DESTRUCTIVE_MENU_ITEM)}>
                  <Icon className="mr-2 h-4 w-4" />
                  {action.label}
                </DropdownMenuItem>
              </React.Fragment>
            );
          })}
        </ConnectRowMenu>
      }
    >
      <div className="relative z-[1] flex w-4 flex-shrink-0 items-center">
        <Checkbox
          checked={selected}
          onCheckedChange={(checked) => onSelectChange(checked === true)}
          {...checkboxProps}
          aria-label={selectLabel}
          className="h-4 w-4"
        />
      </div>
      <ConnectRowCell width={COLUMN_WIDTHS.name}>
        <RowTitle>{name}</RowTitle>
      </ConnectRowCell>
      <ConnectRowCell width={COLUMN_WIDTHS.trigger}>
        <StatusChip tone={triggerTone}>{triggerLabel}</StatusChip>
      </ConnectRowCell>
      <ConnectRowCell width={COLUMN_WIDTHS.status}>
        <StatusChip status={status}>{statusLabel}</StatusChip>
      </ConnectRowCell>
      <ConnectRowCell width={COLUMN_WIDTHS.lastModified}>
        <RowDate>{lastModified}</RowDate>
      </ConnectRowCell>
    </ConnectListRow>
  );
}

type WorkflowsClientCopy = ReturnType<typeof useI18n>['t']['weldconnect']['workflowsClient'];

interface EmptyStateCopyArgs {
  copy: WorkflowsClientCopy;
  entityLabel: string;
  category: 'workflow' | 'sequence' | undefined;
  onSeedDefaults: (() => void) | undefined;
  onNewWorkflow: () => void | Promise<void>;
  onOpenCreateDialog: () => void;
}

interface EmptyStateAction {
  label: string;
  onClick: () => void | Promise<void>;
}

/** Description + actions of the empty state, depending on seed-defaults support and the list category. */
function buildEmptyStateCopy({
  copy,
  entityLabel,
  category,
  onSeedDefaults,
  onNewWorkflow,
  onOpenCreateDialog,
}: EmptyStateCopyArgs): {
  description: string;
  action: EmptyStateAction;
  secondaryAction: EmptyStateAction | undefined;
} {
  const createAction: EmptyStateAction = {
    label: copy.createButton.replace('{entityLabel}', entityLabel.toLowerCase()),
    onClick: onNewWorkflow,
  };
  if (onSeedDefaults) {
    return {
      description: copy.emptyDescriptionDefault,
      action: { label: copy.loadDefaultsButton, onClick: onSeedDefaults },
      secondaryAction: createAction,
    };
  }
  if (category === 'workflow') {
    return {
      description: copy.emptyDescriptionWorkflow,
      action: createAction,
      secondaryAction: undefined,
    };
  }
  return {
    description: copy.emptyDescriptionEntity.replace('{entityLabel}', entityLabel.toLowerCase()),
    action: {
      label: copy.createButtonAlt.replace('{entityLabel}', entityLabel),
      onClick: onOpenCreateDialog,
    },
    secondaryAction: undefined,
  };
}

function selectionCheckedState(allSelected: boolean, someSelected: boolean): boolean | 'indeterminate' {
  if (allSelected) return true;
  return someSelected ? 'indeterminate' : false;
}

interface TriggerOptionButtonProps {
  option: CreateTriggerOption;
  taken: string | undefined;
  isSelected: boolean;
  activeInTemplate: string;
  onSelect: (option: CreateTriggerOption | null) => void;
}

function TriggerOptionButton({
  option,
  taken,
  isSelected,
  activeInTemplate,
  onSelect,
}: Readonly<TriggerOptionButtonProps>) {
  const Icon = option.icon;
  let stateClass = 'hover:bg-muted';
  if (isSelected) stateClass = 'bg-teal-50 dark:bg-teal-950/40 ring-1 ring-teal-200 dark:ring-teal-800';
  if (taken) stateClass = 'opacity-40 cursor-not-allowed';
  return (
    <Button
      type="button"
      variant="ghost"
      disabled={!!taken}
      onClick={() => onSelect(isSelected ? null : option)}
      className={cn(
        'h-auto w-full items-start justify-start gap-2.5 py-2 px-2.5 rounded-lg text-left whitespace-normal',
        stateClass,
      )}
    >
      <div className={cn(
        'flex h-7 w-7 shrink-0 items-center justify-center rounded-md mt-0.5',
        isSelected ? 'bg-teal-100 dark:bg-teal-900/40' : 'bg-muted',
      )}>
        <Icon className={cn('w-3.5 h-3.5', isSelected ? 'text-teal-600' : 'text-muted-foreground')} />
      </div>
      <div className="min-w-0 flex-1">
        <span className={cn('text-sm block leading-snug', isSelected ? 'text-teal-700 dark:text-teal-300 font-medium' : 'font-medium')}>
          {option.label}
        </span>
        {option.description && (
          <span className="text-[11px] text-muted-foreground block mt-0.5 leading-snug">
            {option.description}
          </span>
        )}
        {taken && (
          <span className="block text-[10px] text-orange-600 dark:text-orange-400 mt-0.5 truncate">{activeInTemplate.replace('{name}', taken)}</span>
        )}
      </div>
    </Button>
  );
}

interface CreateTriggerPickerProps {
  options: CreateTriggerOption[];
  categories: CreateTriggerCategory[] | undefined;
  takenTriggers: Map<string, string> | undefined;
  selected: CreateTriggerOption | null;
  onSelect: (option: CreateTriggerOption | null) => void;
  triggerLabel: string;
  activeInTemplate: string;
}

function CreateTriggerPicker({
  options,
  categories,
  takenTriggers,
  selected,
  onSelect,
  triggerLabel,
  activeInTemplate,
}: Readonly<CreateTriggerPickerProps>) {
  const renderOption = (opt: CreateTriggerOption) => (
    <TriggerOptionButton
      key={opt.id}
      option={opt}
      taken={takenTriggers?.get(`${opt.entityType}:${opt.eventType}`)}
      isSelected={selected?.id === opt.id}
      activeInTemplate={activeInTemplate}
      onSelect={onSelect}
    />
  );

  const renderCategory = (cat: CreateTriggerCategory) => {
    const catOptions = options.filter((o) => o.category === cat.id);
    if (catOptions.length === 0) return null;
    return (
      <div key={cat.id}>
        <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider px-2 mb-1">
          {cat.label}
        </p>
        <div className="space-y-0.5">{catOptions.map(renderOption)}</div>
      </div>
    );
  };

  return (
    <div className="grid gap-2">
      <Label className="text-sm">{triggerLabel} <span className="text-red-500">*</span></Label>
      <div className="max-h-[320px] overflow-y-auto rounded-lg border p-1.5 space-y-3">
        {categories && categories.length > 0
          ? categories.map(renderCategory)
          : // Flat list fallback (no categories)
            options.map(renderOption)}
      </div>
    </div>
  );
}

export function WorkflowsClient({
  initialWorkflows,
  basePath = '/weldconnect/workflows',
  apiBasePath = '/workflows',
  entityLabel: entityLabelProp,
  entityLabelPlural: entityLabelPluralProp,
  parentLabel,
  parentHref = '/weldconnect',
  showTemplatesButton = true,
  showResetDefaults = false,
  onSeedDefaults,
  onResetDefaults,
  isResetting = false,
  category,
  onNewFromTemplate,
  triggerGroups,
  triggerFilterOptions,
  triggerLabelFn,
  createTriggerOptions,
  createTriggerCategories,
  takenTriggers,
}: Readonly<WorkflowsClientProps>) {
  const { t } = useI18n();
  const st = useTranslations();
  const entityLabel = entityLabelProp ?? t.weldconnect.workflows.workflow;
  const entityLabelPlural = entityLabelPluralProp ?? t.weldconnect.workflows.title;
  // "1 workflow", "2 workflows" in the bulk delete texts.
  const bulkLabel = (count: number) => plural(count, { one: entityLabel, other: entityLabelPlural }, getLocale()).toLowerCase();
  const resolvedParentLabel = parentLabel ?? t.weldconnect.breadcrumbs.connect;
  useBreadcrumbs([
    { label: resolvedParentLabel, href: parentHref },
    { label: entityLabelPlural },
  ]);

  const router = useRouter();
  const [workflows, setWorkflows] = useState<Workflow[]>(initialWorkflows);
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  useCreateIntent(() => setShowCreateDialog(true));
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Sync local state when parent data changes (e.g. after refetch). Also prune
  // any selected ids that no longer exist in the latest data set.
  useEffect(() => {
    setWorkflows(initialWorkflows);
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const validIds = new Set(initialWorkflows.map((w) => w.id));
      const next = new Set([...prev].filter((id) => validIds.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [initialWorkflows]);
  const [newWorkflowName, setNewWorkflowName] = useState('');
  const [selectedCreateTrigger, setSelectedCreateTrigger] = useState<CreateTriggerOption | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [renameTarget, setRenameTarget] = useState<{ id: string; name: string } | null>(null);
  const deleteWorkflowMutation = useDeleteWorkflow(apiBasePath);
  const renameWorkflowMutation = useUpdateWorkflow(apiBasePath);
  const updateStatusMutation = useUpdateWorkflowStatus(apiBasePath);
  const duplicateWorkflowMutation = useDuplicateWorkflow(apiBasePath);
  const createWorkflowMutation = useCreateWorkflow(apiBasePath);
  const isCreating = createWorkflowMutation.isPending;

  // Format date
  const formatDate = useCallback((date: Date | null) => {
    if (!date) return '—';
    const d = new Date(date);
    const now = new Date();
    const diffMs = now.getTime() - d.getTime();
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
    const diffMinutes = Math.floor(diffMs / (1000 * 60));

    if (diffMinutes < 1) {
      return t.weldconnect.workflowsClient.justNow;
    } else if (diffMinutes < 60) {
      return st('sweep.weldconnect.workflowsClient.minutesAgoShort', { count: diffMinutes });
    } else if (diffHours < 24) {
      return st('sweep.weldconnect.workflowsClient.hoursAgoShort', { count: diffHours });
    } else if (diffDays < 30) {
      return st('sweep.weldconnect.workflowsClient.daysAgoShort', { count: diffDays });
    } else {
      return d.toLocaleDateString(getIntlLocale(getLocale()));
    }
  }, [st, t.weldconnect.workflowsClient.justNow]);

  const handleDelete = useCallback((workflowId: string) => {
    setDeleteConfirm(workflowId);
  }, []);

  const confirmDelete = () => {
    if (!deleteConfirm) return;
    deleteWorkflowMutation.mutate(deleteConfirm, {
      onSuccess: () => {
        setWorkflows(workflows.filter(w => w.id !== deleteConfirm));
        setDeleteConfirm(null);
        toast.success(t.weldconnect.workflows.toasts.deleted.replace('{entityLabel}', entityLabel));
      },
      onError: () => {
        toast.error(t.weldconnect.workflows.toasts.deleteFailed.replace('{entityLabel}', entityLabel.toLowerCase()));
      },
    });
  };

  // --- Multi-select / bulk delete ---
  const toggleSelect = useCallback((workflowId: string, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(workflowId);
      else next.delete(workflowId);
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);

  const allSelected = workflows.length > 0 && selectedIds.size === workflows.length;
  const someSelected = selectedIds.size > 0 && !allSelected;

  const toggleSelectAll = useCallback((checked: boolean) => {
    setSelectedIds(checked ? new Set(workflows.map((w) => w.id)) : new Set());
  }, [workflows]);

  const { checkboxProps } = useShiftRangeSelect({
    isSelected: (workflowId) => selectedIds.has(workflowId),
    setSelected: (workflowIds, checked) => setSelectedIds((prev) => withRangeSelected(prev, workflowIds, checked)),
  });

  const confirmBulkDelete = async () => {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    setIsBulkDeleting(true);
    const results = await Promise.allSettled(
      ids.map((id) => deleteWorkflowMutation.mutateAsync(id)),
    );
    const succeeded = new Set(
      ids.filter((_, i) => results[i]?.status === 'fulfilled'),
    );
    const failedCount = ids.length - succeeded.size;

    setWorkflows((prev) => prev.filter((w) => !succeeded.has(w.id)));
    setSelectedIds((prev) => new Set([...prev].filter((id) => !succeeded.has(id))));
    setIsBulkDeleting(false);
    setShowBulkDeleteConfirm(false);

    const labelPlural = entityLabelPlural.toLowerCase();
    if (failedCount === 0) {
      toast.success(
        t.weldconnect.workflows.bulk.deleted
          .replace('{count}', String(succeeded.size))
          .replace('{entityLabel}', bulkLabel(succeeded.size)),
      );
    } else if (succeeded.size > 0) {
      toast.warning(
        t.weldconnect.workflows.bulk.partial
          .replace('{success}', String(succeeded.size))
          .replace('{count}', String(ids.length))
          .replace('{entityLabel}', labelPlural),
      );
    } else {
      toast.error(
        t.weldconnect.workflows.bulk.deleteFailed.replace('{entityLabel}', labelPlural),
      );
    }
  };

  const handleActivate = useCallback((workflowId: string) => {
    updateStatusMutation.mutate({ id: workflowId, status: 'active' }, {
      onSuccess: () => {
        setWorkflows((prev) => prev.map(w =>
          w.id === workflowId ? { ...w, status: 'active' as const } : w
        ));
        toast.success(t.weldconnect.workflows.toasts.activated);
      },
      onError: (err) => {
        const reasons = t.weldconnect.workflowEditorClient.publishIssues as Record<string, string>;
        const reason = getWorkflowIssueCodes(err).map((code) => reasons[code]).find(Boolean);
        toast.error(
          reason ?? (isUnsupportedWorkflowError(err)
            ? t.weldconnect.workflows.toasts.activateUnsupported
            : (planLimitMessage(err) ?? t.weldconnect.workflows.toasts.activateFailed)),
        );
      },
    });
  }, [updateStatusMutation, t]);

  const handlePause = useCallback((workflowId: string) => {
    updateStatusMutation.mutate({ id: workflowId, status: 'paused' }, {
      onSuccess: () => {
        setWorkflows((prev) => prev.map(w =>
          w.id === workflowId ? { ...w, status: 'paused' as const } : w
        ));
        toast.success(t.weldconnect.workflows.toasts.paused);
      },
      onError: () => {
        toast.error(t.weldconnect.workflows.toasts.pauseFailed);
      },
    });
  }, [updateStatusMutation, t.weldconnect.workflows.toasts.paused, t.weldconnect.workflows.toasts.pauseFailed]);

  const handleDuplicate = useCallback((workflow: Workflow) => {
    duplicateWorkflowMutation.mutate({ id: workflow.id }, {
      onSuccess: () => {
        toast.success(t.weldconnect.workflows.toasts.duplicated);
      },
      onError: () => {
        toast.error(t.weldconnect.workflows.toasts.duplicateFailed);
      },
    });
  }, [duplicateWorkflowMutation, t.weldconnect.workflows.toasts.duplicated, t.weldconnect.workflows.toasts.duplicateFailed]);

  const handleCreateWorkflow = () => {
    if (!newWorkflowName.trim()) return;
    if (createTriggerOptions && !selectedCreateTrigger) return;

    const payload: Parameters<typeof createWorkflowMutation.mutate>[0] = {
      name: newWorkflowName.trim(),
    };

    if (selectedCreateTrigger) {
      payload.triggers = [{
        id: `trigger-${Date.now()}`,
        type: 'entity_event',
        isEnabled: true,
        entityType: selectedCreateTrigger.entityType,
        eventType: selectedCreateTrigger.eventType,
        name: selectedCreateTrigger.label,
      }];
    }

    createWorkflowMutation.mutate(payload, {
      onSuccess: (data) => {
        setShowCreateDialog(false);
        setNewWorkflowName('');
        setSelectedCreateTrigger(null);
        if (data?.data?.id) {
          router.push(`${basePath}/${data.data.id}/edit`);
        }
      },
      onError: () => {
        toast.error(t.weldconnect.workflows.toasts.createFailed);
      },
    });
  };

  // Nothing is created until the dialog is confirmed: creating on click left an
  // "Untitled workflow" draft behind for every press, also when the user backed out.
  const handleNewWorkflow = () => setShowCreateDialog(true);

  const confirmRename = () => {
    const name = renameTarget?.name.trim();
    if (!renameTarget || !name) return;
    const { id } = renameTarget;
    renameWorkflowMutation.mutate({ id, data: { name } }, {
      onSuccess: () => {
        setWorkflows((prev) => prev.map((w) => (w.id === id ? { ...w, name } : w)));
        setRenameTarget(null);
        toast.success(t.weldconnect.workflows.toasts.renamed);
      },
      onError: () => {
        toast.error(t.weldconnect.workflows.toasts.renameFailed);
      },
    });
  };

  // Filter configs
  const filterConfigs: FilterConfig[] = useMemo(() => [
    {
      field: 'status',
      label: t.weldconnect.workflows.filters.status,
      options: [
        { value: 'active', label: t.weldconnect.workflows.statuses.active },
        { value: 'paused', label: t.weldconnect.workflows.statuses.paused },
        { value: 'draft', label: t.weldconnect.workflows.statuses.draft },
      ],
    },
    {
      field: 'triggerType',
      label: t.weldconnect.workflows.filters.trigger,
      options: triggerFilterOptions || (category === 'workflow'
        // WeldConnect's own triggers (see app/weldconnect/mvp.ts).
        ? [
            { value: 'entity_event', label: getTriggerLabel(t, 'entity_event') },
            { value: 'schedule', label: getTriggerLabel(t, 'schedule') },
          ]
        : [
            { value: 'schedule', label: t.weldconnect.workflows.triggerTypes.schedule },
            { value: 'webhook', label: t.weldconnect.workflows.triggerTypes.webhook },
            { value: 'manual', label: t.weldconnect.workflows.triggerTypes.manual },
          ]),
    },
  ], [triggerFilterOptions, category, t]);

  // Group configs — use trigger-based groups if provided, otherwise group by status
  const groupConfigs: GroupConfig<Workflow>[] = useMemo(() => {
    if (triggerGroups && triggerGroups.length > 0) {
      return triggerGroups;
    }
    // What is running comes first; drafts are work in progress.
    return [
      {
        id: 'active',
        label: t.weldconnect.workflows.statuses.active,
        sortOrder: 1,
        filter: (w) => w.status === 'active',
      },
      {
        id: 'paused',
        label: t.weldconnect.workflows.statuses.paused,
        sortOrder: 2,
        filter: (w) => w.status === 'paused',
      },
      {
        id: 'draft',
        label: t.weldconnect.workflows.statuses.draft,
        sortOrder: 3,
        filter: (w) => w.status === 'draft',
      },
    ];
  }, [triggerGroups, t]);

  // Apply filters
  const applyFilters = useCallback((items: Workflow[], filters: ActiveFilter[]) => {
    let result = items;

    filters.forEach(filter => {
      if (!filter.operator || !filter.value) return;

      if (filter.field === 'status') {
        result = filter.operator === 'is'
          ? result.filter(w => w.status === filter.value)
          : result.filter(w => w.status !== filter.value);
      } else if (filter.field === 'triggerType') {
        result = filter.operator === 'is'
          ? result.filter(w => w.triggerType?.toLowerCase() === filter.value)
          : result.filter(w => w.triggerType?.toLowerCase() !== filter.value);
      }
    });

    return result;
  }, []);

  // Header columns. Like the task list, the first header starts at the left
  // edge, above the row checkbox; the flex column absorbs the checkbox width.
  const headerColumns: HeaderColumn[] = useMemo(() => [
    { id: 'name', header: entityLabel, width: COLUMN_WIDTHS.name },
    { id: 'trigger', header: t.weldconnect.workflows.columns.trigger, width: COLUMN_WIDTHS.trigger },
    { id: 'status', header: t.weldconnect.workflows.columns.status, width: COLUMN_WIDTHS.status },
    { id: 'lastModified', header: t.weldconnect.workflows.columns.lastModified, width: COLUMN_WIDTHS.lastModified },
  ], [entityLabel, t]);

  const rowOpenPath = useCallback((id: string) => `${basePath}/${id}/edit`, [basePath]);

  // Render row — the task-row styled WorkflowRow above.
  const renderRow = useCallback((workflow: Workflow) => {
    const triggerKey = workflow.triggerType?.toLowerCase() || 'manual';
    // A workflow without a trigger yet is not a "Manual" one.
    const fallbackTriggerLabel = workflow.triggerType
      ? getTriggerLabel(t, triggerKey)
      : t.weldconnect.workflowsClient.noTrigger;
    const triggerLabel = triggerLabelFn ? triggerLabelFn(workflow.triggerType || '') : fallbackTriggerLabel;
    // Custom trigger labels keep the "event" tone; otherwise use the per-type tone.
    const triggerTone: ChipTone = triggerLabelFn ? 'indigo' : triggerTones[triggerKey] ?? 'gray';

    const actions: WorkflowRowAction[] = [
      {
        id: 'open',
        label: category === 'workflow'
          ? t.weldconnect.workflows.actions.open
          : t.weldconnect.workflows.actions.edit,
        icon: Edit,
        onSelect: () => router.push(rowOpenPath(workflow.id)),
      },
      ...(category === 'workflow'
        ? [{
            id: 'rename',
            label: t.weldconnect.workflows.actions.rename,
            icon: PencilLine,
            onSelect: () => setRenameTarget({ id: workflow.id, name: workflow.name }),
          } satisfies WorkflowRowAction]
        : []),
      {
        id: 'duplicate',
        label: t.weldconnect.workflows.actions.duplicate,
        icon: Copy,
        onSelect: () => handleDuplicate(workflow),
      },
      {
        id: 'activate',
        label: t.weldconnect.workflows.actions.activate,
        icon: Play,
        separatorBefore: true,
        hidden: workflow.status === 'active',
        onSelect: () => handleActivate(workflow.id),
      },
      {
        id: 'pause',
        label: t.weldconnect.workflows.actions.pause,
        icon: Pause,
        separatorBefore: true,
        hidden: workflow.status !== 'active',
        onSelect: () => handlePause(workflow.id),
      },
      {
        id: 'delete',
        label: t.weldconnect.workflows.actions.delete,
        icon: Trash2,
        separatorBefore: true,
        destructive: true,
        onSelect: () => handleDelete(workflow.id),
      },
    ];

    return (
      <WorkflowRow
        key={workflow.id}
        name={workflow.name}
        triggerLabel={triggerLabel}
        triggerTone={triggerTone}
        status={workflow.status}
        statusLabel={t.weldconnect.workflows.statuses[workflow.status] ?? workflow.status}
        lastModified={formatDate(workflow.updatedAt ?? null)}
        selected={selectedIds.has(workflow.id)}
        selectLabel={workflow.name}
        onSelectChange={(checked) => toggleSelect(workflow.id, checked)}
        checkboxProps={checkboxProps(workflow.id)}
        onOpen={() => router.push(rowOpenPath(workflow.id))}
        actions={actions.filter((a) => !a.hidden)}
        actionsLabel={t.common.actions.openMenu}
      />
    );
  }, [router, category, t, handleDelete, handleActivate, handlePause, handleDuplicate, triggerLabelFn, selectedIds, toggleSelect, checkboxProps, formatDate, rowOpenPath]);

  return (
    <>
      {/* Delete Confirm */}
      <ConfirmDialog
        open={!!deleteConfirm}
        onOpenChange={(open) => { if (!open) setDeleteConfirm(null); }}
        title={t.weldconnect.workflows.deleteConfirm.title.replace('{entityLabel}', entityLabel)}
        description={t.weldconnect.workflows.deleteConfirm.description.replace('{entityLabel}', entityLabel.toLowerCase())}
        confirmLabel={t.weldconnect.workflows.deleteConfirm.confirmLabel}
        variant="destructive"
        loading={deleteWorkflowMutation.isPending}
        onConfirm={confirmDelete}
      />

      {/* Bulk Delete Confirm */}
      <ConfirmDialog
        open={showBulkDeleteConfirm}
        onOpenChange={(open) => { if (!open) setShowBulkDeleteConfirm(false); }}
        title={t.weldconnect.workflows.bulk.confirmTitle
          .replace('{count}', String(selectedIds.size))
          .replace('{entityLabel}', bulkLabel(selectedIds.size))}
        description={selectedIds.size === 1
          // One selected: "this workflow", not "these 1 workflows".
          ? t.weldconnect.workflows.deleteConfirm.description.replace('{entityLabel}', bulkLabel(1))
          : t.weldconnect.workflows.bulk.confirmDescription
              .replace('{count}', String(selectedIds.size))
              .replace('{entityLabel}', bulkLabel(selectedIds.size))}
        confirmLabel={t.weldconnect.workflows.bulk.confirmLabel}
        variant="destructive"
        loading={isBulkDeleting}
        onConfirm={confirmBulkDelete}
      />

      {/* Reset Defaults Confirm */}
      {showResetDefaults && (
        <ConfirmDialog
          open={showResetConfirm}
          onOpenChange={setShowResetConfirm}
          title={t.weldconnect.workflows.resetDefaults.title}
          description={t.weldconnect.workflows.resetDefaults.description}
          confirmLabel={t.weldconnect.workflows.resetDefaults.confirmLabel}
          variant="destructive"
          loading={isResetting}
          onConfirm={() => {
            onResetDefaults?.();
            setShowResetConfirm(false);
          }}
        />
      )}

      {/* Create Workflow Dialog */}
      <Dialog open={showCreateDialog} onOpenChange={(open) => {
        setShowCreateDialog(open);
        if (!open) { setNewWorkflowName(''); setSelectedCreateTrigger(null); }
      }}>
        <DialogContent className={cn("sm:max-w-[400px]", createTriggerOptions && "sm:max-w-[480px]")}>
          <DialogHeader>
            <DialogTitle>{t.weldconnect.workflows.dialogs.createTitle.replace('{entityLabel}', entityLabel)}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="workflow-name" className="text-sm">
                {t.weldconnect.workflows.dialogs.nameLabel.replace('{entityLabel}', entityLabel)}
              </Label>
              <Input
                id="workflow-name"
                placeholder={t.weldconnect.workflows.dialogs.namePlaceholder.replace('{entityLabel}', entityLabel.toLowerCase())}
                value={newWorkflowName}
                onChange={(e) => setNewWorkflowName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newWorkflowName.trim() && (!createTriggerOptions || selectedCreateTrigger)) {
                    handleCreateWorkflow();
                  }
                }}
                autoFocus
              />
            </div>

            {createTriggerOptions && (
              <CreateTriggerPicker
                options={createTriggerOptions}
                categories={createTriggerCategories}
                takenTriggers={takenTriggers}
                selected={selectedCreateTrigger}
                onSelect={setSelectedCreateTrigger}
                triggerLabel={t.weldconnect.workflows.dialogs.triggerLabel}
                activeInTemplate={t.weldconnect.workflows.dialogs.activeIn}
              />
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowCreateDialog(false)}>
              {t.weldconnect.variables.dialog.cancel}
            </Button>
            <Button
              onClick={handleCreateWorkflow}
              disabled={!newWorkflowName.trim() || (!!createTriggerOptions && !selectedCreateTrigger) || isCreating}
            >
              {isCreating ? t.weldconnect.variables.dialog.creating : t.weldconnect.workflows.createWorkflow}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Rename Dialog */}
      <Dialog open={!!renameTarget} onOpenChange={(open) => { if (!open) setRenameTarget(null); }}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle>{t.weldconnect.workflows.dialogs.renameTitle.replace('{entityLabel}', entityLabel.toLowerCase())}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-2 py-4">
            <Label htmlFor="workflow-rename" className="text-sm">
              {t.weldconnect.workflows.dialogs.nameLabel.replace('{entityLabel}', entityLabel)}
            </Label>
            <Input
              id="workflow-rename"
              value={renameTarget?.name ?? ''}
              maxLength={255}
              onChange={(e) => setRenameTarget((prev) => (prev ? { ...prev, name: e.target.value } : prev))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') confirmRename();
              }}
              autoFocus
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameTarget(null)}>
              {t.weldconnect.variables.dialog.cancel}
            </Button>
            <Button onClick={confirmRename} disabled={!renameTarget?.name.trim() || renameWorkflowMutation.isPending}>
              {t.weldconnect.workflows.actions.rename}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk selection toolbar */}
      {selectedIds.size > 0 && (
        <div className="flex items-center gap-3 px-3 md:px-4 h-[53px] border-b border-border bg-muted/40">
          <Checkbox
            checked={selectionCheckedState(allSelected, someSelected)}
            onCheckedChange={(checked) => toggleSelectAll(checked === true)}
            aria-label={t.weldconnect.workflows.bulk.selectAll}
          />
          <span className="text-sm font-medium">
            {t.weldconnect.workflows.bulk.selected.replace('{count}', String(selectedIds.size))}
          </span>
          <div className="ml-auto flex items-center gap-2">
            <Button variant="ghost" size="sm" className="h-8" onClick={clearSelection}>
              {t.weldconnect.workflows.bulk.clear}
            </Button>
            <Button
              variant="destructive"
              size="sm"
              className="h-8"
              onClick={() => setShowBulkDeleteConfirm(true)}
              disabled={isBulkDeleting}
            >
              <Trash2 className="h-3.5 w-3.5 mr-1" />
              {t.weldconnect.workflows.bulk.delete} ({selectedIds.size})
            </Button>
          </div>
        </div>
      )}

      <EntityList<Workflow>
        items={workflows}
        isLoading={false}
        error={null}
        headerColumns={headerColumns}
        listClassName="@container/workflows"
        filters={filterConfigs}
        groups={groupConfigs}
        maxFilters={5}
        applyFilters={applyFilters}
        renderRow={renderRow}
        onDeleteItem={handleDelete}
        onDuplicateItem={handleDuplicate}
        searchPlaceholder={t.weldconnect.workflowsClient.searchPlaceholder.replace('{entityLabel}', entityLabelPlural.toLowerCase())}
        searchFields={['name', 'description']}
        actionButtons={(showResetDefaults || showTemplatesButton || onNewFromTemplate) ? (
          <div className="flex gap-2">
            {showResetDefaults && onResetDefaults && (
              <Button
                variant="outline"
                size="sm"
                className="h-8"
                onClick={() => setShowResetConfirm(true)}
                disabled={isResetting}
              >
                <RotateCcw className={cn("h-3.5 w-3.5 mr-1", isResetting && "animate-spin")} />
                {t.weldconnect.workflows.resetDefaults.confirmLabel}
              </Button>
            )}
            {onNewFromTemplate && (
              <Button variant="outline" size="sm" className="h-8" onClick={onNewFromTemplate}>
                {t.weldconnect.templates.title}
              </Button>
            )}
            {showTemplatesButton && (
              <Button variant="outline" size="sm" className="h-8" asChild>
                <Link href="/weldconnect/templates">
                  {t.weldconnect.templates.title}
                </Link>
              </Button>
            )}
          </div>
        ) : undefined}
        createButton={
          category === 'workflow'
            ? {
                label: t.weldconnect.workflowsClient.createButton.replace('{entityLabel}', entityLabel.toLowerCase()),
                onClick: handleNewWorkflow,
              }
            : {
                label: t.weldconnect.workflowsClient.createButtonAlt.replace('{entityLabel}', entityLabel),
                onClick: () => setShowCreateDialog(true),
              }
        }
        emptyState={{
          icon: (
            <EmptyStateIllustration>
              <svg width="140" height="120" viewBox="0 0 140 120" fill="none" xmlns="http://www.w3.org/2000/svg">
                {/* Bezier connections */}
                <path d="M46 32L46 38C46 44 52 44 58 44L62 44" className="stroke-gray-200 dark:stroke-border" strokeWidth="1" fill="none" />
                <path d="M108 50L112 50C118 50 118 56 118 62L118 66C118 72 112 72 106 72L80 72" className="stroke-gray-200 dark:stroke-border" strokeWidth="1" fill="none" />
                <path d="M42 78L38 78C32 78 32 84 32 90L32 92C32 98 38 98 44 98L58 98" className="stroke-gray-200 dark:stroke-border" strokeWidth="1" fill="none" />
                {/* Arrow dots at connection ends */}
                <circle cx="62" cy="44" r="2" className="fill-gray-200 dark:fill-border" />
                <circle cx="80" cy="72" r="2" className="fill-gray-200 dark:fill-border" />
                <circle cx="58" cy="98" r="2" className="fill-gray-200 dark:fill-border" />
                {/* Card 1 — Trigger */}
                <rect x="22" y="14" width="48" height="18" rx="5" className="fill-white dark:fill-secondary" />
                <rect x="22" y="14" width="48" height="18" rx="5" className="stroke-gray-200 dark:stroke-border" strokeWidth="1" />
                <rect x="30" y="21" width="20" height="2.5" rx="1.25" className="fill-gray-200 dark:fill-border" opacity="0.5" />
                <rect x="53" y="21" width="10" height="2.5" rx="1.25" className="fill-gray-200 dark:fill-border" opacity="0.3" />
                {/* Card 2 — Action */}
                <rect x="62" y="36" width="48" height="18" rx="5" className="fill-white dark:fill-secondary" />
                <rect x="62" y="36" width="48" height="18" rx="5" className="stroke-gray-200 dark:stroke-border" strokeWidth="1" />
                <rect x="70" y="43" width="24" height="2.5" rx="1.25" className="fill-gray-200 dark:fill-border" opacity="0.5" />
                <rect x="97" y="43" width="6" height="2.5" rx="1.25" className="fill-gray-200 dark:fill-border" opacity="0.3" />
                {/* Card 3 — Condition */}
                <rect x="42" y="64" width="38" height="18" rx="5" className="fill-white dark:fill-secondary" />
                <rect x="42" y="64" width="38" height="18" rx="5" className="stroke-gray-200 dark:stroke-border" strokeWidth="1" />
                <rect x="50" y="71" width="18" height="2.5" rx="1.25" className="fill-gray-200 dark:fill-border" opacity="0.5" />
                {/* Card 4 — End */}
                <rect x="58" y="90" width="48" height="18" rx="5" className="fill-white dark:fill-secondary" />
                <rect x="58" y="90" width="48" height="18" rx="5" className="stroke-gray-200 dark:stroke-border" strokeWidth="1" />
                <rect x="66" y="97" width="28" height="2.5" rx="1.25" className="fill-gray-200 dark:fill-border" opacity="0.5" />
                <rect x="97" y="97" width="4" height="2.5" rx="1.25" className="fill-gray-200 dark:fill-border" opacity="0.3" />
              </svg>
            </EmptyStateIllustration>
          ),
          title: t.weldconnect.workflowsClient.emptyTitle.replace('{entityLabel}', entityLabelPlural.toLowerCase()),
          ...buildEmptyStateCopy({
            copy: t.weldconnect.workflowsClient,
            entityLabel,
            category,
            onSeedDefaults,
            onNewWorkflow: handleNewWorkflow,
            onOpenCreateDialog: () => setShowCreateDialog(true),
          }),
        }}
        noResultsState={{
          title: t.weldconnect.workflowsClient.noResultsTitle.replace('{entityLabel}', entityLabelPlural.toLowerCase()),
          description: t.weldconnect.workflowsClient.noResultsDescription.replace('{entityLabel}', entityLabelPlural.toLowerCase()),
        }}
      />
    </>
  );
}
