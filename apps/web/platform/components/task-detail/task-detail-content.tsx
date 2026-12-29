
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { startOfDay } from 'date-fns';
import { useTaskDates } from '@/contexts/task-dates-context';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationsType } from '@/lib/i18n/types';
import {
  Trash2,
  Repeat2,
  User,
  Calendar as CalendarIcon,
  CalendarX,
  Building,
  Flag,
  CircleDot,
  Clock,
  Tag,
  Plus,
  Upload,
  X,
  FileText,
  FileImage,
  FileVideo,
  File,
  Download,
  Pencil,
  AtSign,
  ChevronRight,
  EllipsisVertical,
  Pin,
  Sparkles,
  Github,
  ExternalLink,
  Hash,
 ChartNoAxesGantt, History, Smile, Bold, Italic, Strikethrough, Code, List, ListOrdered, Highlighter } from 'lucide-react';
import { useTranslations } from '@weldsuite/i18n/client';
import { Input } from '@weldsuite/ui/components/input';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { MemberAvatar } from '@/components/member-avatar';
import { AssigneeAvatar, RecordAvatar } from './task-avatars';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from '@weldsuite/ui/components/command';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  PopoverAnchor,
} from '@weldsuite/ui/components/popover';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { Calendar } from '@weldsuite/ui/components/calendar';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Label } from '@weldsuite/ui/components/label';
import { cn } from '@/lib/utils';
import { useDrawerFieldVisibility } from '@/hooks/use-drawer-field-visibility';
import { DrawerFieldSettings } from '@weldsuite/ui/components/drawer-field-settings';
import type { Task } from '@/hooks/use-crm-tasks';
import { TaskNumberBadge } from '@/components/weldflow/task-number-badge';
import {
  PickerCheck,
  ClearPickerItem,
  PickerScrollArea,
  PickerFooter,
  focusPickerList,
} from '@weldsuite/ui/components/picker-menu';
import { formatLocalized as format } from '@/lib/i18n/date-locale';
import { useFileUpload } from '@/hooks/use-file-upload';
import { toast } from 'sonner';
import { EntityAuditPanel } from '@/components/entity-audit-panel';
import { PageTabs, type PageTab } from '@weldsuite/ui/components/page-tabs';
import { EmojiPicker } from '@/app/weldchat/components/emoji-picker';
import { MentionAutocomplete, type MentionSelection } from '@/app/weldchat/components/mention-autocomplete';
import { useWorkspaceMembers } from '@/hooks/queries/use-weldchat-queries';
import { useLinkedRepos } from '@/hooks/queries/use-github-queries';
import { subtaskDrafts } from '@/lib/unsent-drafts';
import { InlineSubtaskInput } from './inline-subtask-input';
import { TaskDurationField } from './task-duration-field';
import { TaskSourceHr } from './task-source-hr';
import { TaskSourceTicket } from './task-source-ticket';
import { Link } from '@/lib/router';
import { normalizeTaskStatus } from '@weldsuite/app-api-client/schemas/tasks';
import { useProjectStages, stageOfTask } from '@/hooks/queries/use-project-stages-queries';
import { localizeStageName } from '@/app/weldflow/lib/stage-labels';
import { descriptionToHtml, escapeHtml } from './description-html';
import { activateOnKey } from '@/lib/activate-on-key';
import { useObjectPanelNavigationSource } from '@/components/object-panel/use-object-panel-navigation';
import { runEditorCommand, isEditorCommandActive } from '@weldsuite/ui/lib/editor-commands';
import { CustomFieldsSidebarSection } from '@/components/custom-fields/custom-fields-sidebar-section';

// Status configuration (color only — labels are translated at render time via
// `useTaskStatusLabels()` / `useTaskPriorityLabels()` / `useTaskRepeatLabels()` below)
const statusConfig = {
  'backlog': { color: 'bg-gray-100 dark:bg-secondary text-gray-600 dark:text-muted-foreground' },
  'todo': { color: 'bg-gray-100 dark:bg-secondary text-gray-600 dark:text-muted-foreground' },
  'in_progress': { color: 'bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400' },
  'review': { color: 'bg-yellow-50 dark:bg-yellow-950 text-yellow-600 dark:text-yellow-400' },
  'testing': { color: 'bg-purple-50 dark:bg-purple-950 text-purple-600 dark:text-purple-400' },
  'done': { color: 'bg-emerald-50 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400' },
  'cancelled': { color: 'bg-gray-100 dark:bg-secondary text-gray-600 dark:text-muted-foreground' },
};

/** The pill colour of a status, or of a project stage's system status. */
function statusColor(status: string): string | undefined {
  return (statusConfig as Record<string, { color: string } | undefined>)[status]?.color;
}

// Priority configuration (color only — see note above)
const priorityConfig = {
  'low': { color: 'bg-gray-100 dark:bg-secondary text-gray-600 dark:text-muted-foreground' },
  'medium': { color: 'bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400' },
  'high': { color: 'bg-orange-50 dark:bg-orange-950 text-orange-600 dark:text-orange-400' },
  'urgent': { color: 'bg-red-50 dark:bg-red-950 text-red-600 dark:text-red-400' },
  'critical': { color: 'bg-red-50 dark:bg-red-950 text-red-600 dark:text-red-400' },
};

/** Every priority the panel shows, as the task lists do. */
export const TASK_PANEL_PRIORITIES = ['low', 'medium', 'high', 'urgent', 'critical'] as const;

/**
 * What the priority picker offers, as before. "urgent" and "critical" come
 * from WeldFlow's lists, an import or an agent: the panel shows them, and
 * picking another priority replaces them. Goals and CRM tasks have neither.
 */
const PRIORITY_CHOICES = ['low', 'medium', 'high'] as const;
type PickablePriority = (typeof PRIORITY_CHOICES)[number];

// Repeat configuration
const repeatOrder = ['daily', 'weekly', 'biweekly', 'monthly', 'yearly'] as const;

function useTaskStatusLabels(t: (path: string, params?: Record<string, unknown>) => string): Record<keyof typeof statusConfig, string> {
  return {
    backlog: t('sweep.shared.taskStatus.backlog'),
    todo: t('sweep.shared.taskStatus.todo'),
    in_progress: t('sweep.shared.taskStatus.inProgress'),
    review: t('sweep.shared.taskStatus.inReview'),
    testing: t('sweep.shared.taskStatus.testing'),
    done: t('sweep.shared.taskStatus.done'),
    cancelled: t('sweep.shared.taskStatus.cancelled'),
  };
}

/** One choice in a task's status picker. */
interface TaskStatusOption {
  key: string;
  /** What the picker's search matches. */
  value: string;
  label: string;
  update: Pick<TaskUpdateData, 'status' | 'stageId'>;
  selected: boolean;
}

/**
 * The statuses a task can have: its project's stages when the project has
 * them, the built-in list otherwise. Also the pill for the current one, and
 * how History names a status or a stage.
 */
function useTaskStatusOptions(
  t: (path: string, params?: Record<string, unknown>) => string,
  task: Task,
  projectId: string | null | undefined,
) {
  const statusLabels = useTaskStatusLabels(t);
  const stagesQuery = useProjectStages(projectId);
  const projectStages = useMemo(() => (projectId ? (stagesQuery.data ?? []) : []), [projectId, stagesQuery.data]);
  const stageLabel = useCallback(
    (name: string, systemStatus: string) =>
      localizeStageName(name, systemStatus, {
        statusBacklog: t('projects.tasks.statusBacklog'),
        statusTodo: t('projects.tasks.statusTodo'),
        statusInProgress: t('projects.tasks.statusInProgress'),
        statusInReview: t('projects.tasks.statusInReview'),
        statusTesting: t('projects.tasks.statusTesting'),
        statusDone: t('projects.tasks.statusDone'),
        statusCancelled: t('projects.tasks.statusCancelled'),
      }),
    [t],
  );
  const currentStage = stageOfTask(projectStages, task as Task & { stageId?: string | null });
  // History shows the project's own status names, not the raw values.
  const formatHistoryValue = useCallback(
    (key: string, value: unknown): string | undefined => {
      if (typeof value !== 'string') return undefined;
      if (key === 'stageId') {
        const stage = projectStages.find((st) => st.id === value);
        return stage ? stageLabel(stage.name, stage.systemStatus) : undefined;
      }
      if (key !== 'status') return undefined;
      const status = normalizeTaskStatus(value);
      const stage = projectStages.find((st) => st.systemStatus === status);
      if (stage) return stageLabel(stage.name, stage.systemStatus);
      return statusLabels[status as keyof typeof statusLabels];
    },
    [projectStages, stageLabel, statusLabels],
  );
  const statusOptions: TaskStatusOption[] =
    projectStages.length > 0
      ? projectStages.map((stage) => ({
          key: stage.id,
          value: `${stage.name} ${stage.id}`,
          label: stageLabel(stage.name, stage.systemStatus),
          update: { status: stage.systemStatus as Task['status'], stageId: stage.id },
          selected: currentStage?.id === stage.id,
        }))
      : (Object.keys(statusConfig) as Array<keyof typeof statusConfig>).map((key) => ({
          key,
          value: key,
          label: statusLabels[key],
          update: { status: key as Task['status'] },
          selected: task.status === key,
        }));
  const statusPill = currentStage
    ? { label: stageLabel(currentStage.name, currentStage.systemStatus), color: statusColor(currentStage.systemStatus) }
    : { label: statusLabels[task.status], color: statusColor(task.status) };
  return { statusOptions, statusPill, formatHistoryValue };
}

function useTaskPriorityLabels(t: (path: string, params?: Record<string, unknown>) => string): Record<keyof typeof priorityConfig, string> {
  return {
    low: t('sweep.shared.taskPriority.low'),
    medium: t('sweep.shared.taskPriority.medium'),
    high: t('sweep.shared.taskPriority.high'),
    urgent: t('sweep.shared.taskPriority.urgent'),
    critical: t('sweep.shared.taskPriority.critical'),
  };
}

function useTaskRepeatLabels(t: (path: string, params?: Record<string, unknown>) => string): Record<typeof repeatOrder[number], string> {
  return {
    daily: t('sweep.shared.taskRepeat.daily'),
    weekly: t('sweep.shared.taskRepeat.weekly'),
    biweekly: t('sweep.shared.taskRepeat.biweekly'),
    monthly: t('sweep.shared.taskRepeat.monthly'),
    yearly: t('sweep.shared.taskRepeat.yearly'),
  };
}

/**
 * Project labels are stored two different ways depending on which UI created
 * them:
 *   - Created via the project settings → stored as a Tailwind class string
 *     like "bg-red-500" (the colored-square palette).
 *   - Created via the task-dialog quick-create → stored as a hex like
 *     "#ef4444".
 *
 * The label picker rendered `style={{ backgroundColor: label.color }}` —
 * which works for hex but produces invalid CSS for the Tailwind-class form
 * (the pill ends up with no background, and the hardcoded `text-white` then
 * leaves the label invisible against the popover's white surface). This
 * resolver normalizes both shapes to a hex and returns a contrast-aware text
 * color computed from that hex.
 */
const LABEL_TAILWIND_TO_HEX: Record<string, string> = {
  'bg-red-500': '#ef4444',
  'bg-pink-500': '#ec4899',
  'bg-purple-500': '#a855f7',
  'bg-indigo-500': '#6366f1',
  'bg-blue-500': '#3b82f6',
  'bg-cyan-500': '#06b6d4',
  'bg-teal-500': '#14b8a6',
  'bg-green-500': '#22c55e',
  'bg-yellow-500': '#eab308',
  'bg-orange-500': '#f97316',
  'bg-amber-500': '#f59e0b',
  'bg-gray-500': '#6b7280',
};

const LABEL_COLOR_OPTIONS = Object.keys(LABEL_TAILWIND_TO_HEX);

/**
 * Labels picker — the stock shadcn Command list (same as the Assignees
 * picker): toggle labels, clear them, and, while the workspace has no labels
 * yet, a "Create label" item that opens the create-label dialog.
 */
function LabelsMenu({
  task,
  availableLabels,
  onUpdate,
  onRequestCreate,
  settingsHref,
}: Readonly<{
  task: Task;
  availableLabels: NonNullable<TaskDetailContentProps['availableLabels']>;
  onUpdate: (taskId: string, data: TaskUpdateData) => void;
  /** Set when labels can be created; opens the create-label dialog. */
  onRequestCreate?: () => void;
  /** Where labels are managed, linked when there are none and none can be created here. */
  settingsHref?: string;
}>) {
  const t = useTranslations();
  const selected = task.labels ?? [];

  return (
    <Command className="outline-hidden">
      <CommandList className="max-h-none overflow-visible">
        <PickerScrollArea>
          {availableLabels.length > 0 && (
            <CommandGroup>
              {availableLabels.map((label) => {
                const isSelected = selected.includes(label.id);
                return (
                  <CommandItem
                    key={label.id}
                    value={`${label.name} ${label.id}`}
                    onSelect={() =>
                      onUpdate(task.id, {
                        labels: isSelected ? selected.filter((id) => id !== label.id) : [...selected, label.id],
                      })
                    }
                  >
                    <span
                      className="inline-flex items-center h-[22px] px-2 rounded text-[12px] font-medium leading-none"
                      style={{
                        backgroundColor: resolveLabelHex(label.color),
                        color: readableLabelTextColor(label.color),
                      }}
                    >
                      {label.name}
                    </span>
                    <PickerCheck selected={isSelected} />
                  </CommandItem>
                );
              })}
            </CommandGroup>
          )}
          {availableLabels.length === 0 && !onRequestCreate && (
            <div className="px-2 py-6 text-center text-sm text-muted-foreground">
              {t('sweep.shared.noLabelsYet')}
              {settingsHref && (
                <Link href={settingsHref} className="mt-1 block text-foreground underline underline-offset-2">
                  {t('sweep.shared.manageLabelsInSettings')}
                </Link>
              )}
            </div>
          )}
        </PickerScrollArea>
        {(onRequestCreate || selected.length > 0) && (
          // With no labels yet this group is the whole menu, so it needs no
          // separator above it.
          <>
            {availableLabels.length > 0 && <CommandSeparator />}
            <CommandGroup>
              {onRequestCreate && (
                <CommandItem onSelect={onRequestCreate}>
                  <Plus />
                  {t('sweep.shared.createLabel')}
                </CommandItem>
              )}
              {selected.length > 0 && (
                <ClearPickerItem label={t('sweep.shared.clearAll')} onSelect={() => onUpdate(task.id, { labels: [] })} />
              )}
            </CommandGroup>
          </>
        )}
      </CommandList>
    </Command>
  );
}

/**
 * "Create label" dialog — the platform's standard create popup (title, a
 * color button + name field, Cancel / Create), opened from the labels picker.
 */
function CreateLabelDialog({
  open,
  onOpenChange,
  onCreate,
}: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (data: { name: string; color: string }) => Promise<boolean>;
}>) {
  const t = useTranslations();
  const [name, setName] = useState('');
  const [color, setColor] = useState(LABEL_COLOR_OPTIONS[0]);
  const [colorOpen, setColorOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const trimmedName = name.trim();

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setName('');
      setColor(LABEL_COLOR_OPTIONS[0]);
    }
    onOpenChange(next);
  };

  const submit = async () => {
    if (!trimmedName || pending) return;
    setPending(true);
    const created = await onCreate({ name: trimmedName, color });
    setPending(false);
    if (created) handleOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-[400px]" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('sweep.shared.createLabel')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="task-label-name">{t('sweep.shared.labelNamePlaceholder')}</Label>
            <div className="flex items-center gap-2">
              <Popover open={colorOpen} onOpenChange={setColorOpen}>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    className="size-9 shrink-0 rounded-md border border-transparent transition-all hover:scale-105 hover:border-border"
                    style={{ backgroundColor: LABEL_TAILWIND_TO_HEX[color] }}
                    aria-label={t('sweep.shared.changeColor')}
                    title={t('sweep.shared.changeColor')}
                  >
                    <Tag className="size-4 text-white" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-2" align="start">
                  <div className="grid grid-cols-6 gap-1.5">
                    {LABEL_COLOR_OPTIONS.map((option) => (
                      <Button
                        key={option}
                        type="button"
                        variant="ghost"
                        aria-label={option.replace(/^bg-|-500$/g, '')}
                        aria-pressed={color === option}
                        onClick={() => {
                          setColor(option);
                          setColorOpen(false);
                        }}
                        className={cn(
                          'size-7 rounded-md p-0 transition-all hover:scale-110',
                          color === option && 'ring-2 ring-primary ring-offset-1',
                        )}
                        style={{ backgroundColor: LABEL_TAILWIND_TO_HEX[option] }}
                      />
                    ))}
                  </div>
                </PopoverContent>
              </Popover>
              <Input
                id="task-label-name"
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void submit();
                  }
                }}
                className="flex-1"
              />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => handleOpenChange(false)}>
            {t('common.actions.cancel')}
          </Button>
          <Button onClick={() => void submit()} disabled={!trimmedName || pending}>
            {t('common.actions.create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function resolveLabelHex(color: string | null | undefined): string {
  if (!color) return '#6b7280';
  if (color.startsWith('#')) return color;
  return LABEL_TAILWIND_TO_HEX[color] ?? '#6b7280';
}

/**
 * Choose readable text (white or gray-800) for a label pill, computed from
 * the resolved hex via the YIQ luminance approximation. Mid-tones split at
 * 160/255 — gives white text on saturated colors and dark text on pale/yellow.
 */
function readableLabelTextColor(color: string | undefined): string {
  const hex = resolveLabelHex(color).replace('#', '');
  if (hex.length !== 3 && hex.length !== 6) return '#ffffff';
  const expand = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
  const r = Number.parseInt(expand.slice(0, 2), 16);
  const g = Number.parseInt(expand.slice(2, 4), 16);
  const b = Number.parseInt(expand.slice(4, 6), 16);
  if ([r, g, b].some(Number.isNaN)) return '#ffffff';
  const yiq = (r * 299 + g * 587 + b * 114) / 1000;
  return yiq >= 160 ? '#1f2937' /* gray-800 */ : '#ffffff';
}

export interface TaskAttachment {
  id: string;
  fileName: string;
  fileKey: string;
  fileSize: number;
  mimeType: string;
  url: string;
}

export interface TaskComment {
  id: string;
  content: string;
  authorId: string;
  authorName: string;
  authorAvatar?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SubtaskItem {
  id: string;
  title: string;
  status: string;
  assignee?: { id: string; name: string; avatar?: string } | null;
  /** Nesting level within the current task's subtree. 0 = direct child of the
   *  task shown in the detail panel, 1 = grandchild, etc. Used to indent rows
   *  in the Subtasks section so deep trees are visible in a flat list. */
  depth?: number;
}

export interface DependencyTask {
  id: string;
  title: string;
  status: string;
  key?: string;
}

/**
 * Partial task patch shapes emitted by the field editors below (status,
 * priority, due date, assignees, linked company, labels, repeat) plus the
 * title/description editors. `TaskPanel#handleUpdate` translates this into
 * the `UpdateTaskInput` PATCH payload.
 */
export interface TaskUpdateData {
  title?: string;
  description?: string;
  status?: Task['status'];
  /** The project stage picked with the status; the API keeps task and stage in step. */
  stageId?: string;
  priority?: PickablePriority;
  /** `null` clears the date (`undefined` means "leave it alone"). */
  dueDate?: Date | null;
  startDate?: Date | null;
  assignee?: NonNullable<Task['assignee']> | null;
  assignees?: NonNullable<Task['assignees']> | null;
  linkedCompany?: NonNullable<Task['linkedCompany']> | null;
  /** CRM person link, mutually exclusive with `linkedCompany`. */
  linkedPerson?: NonNullable<Task['linkedPerson']> | null;
  labels?: string[];
  /** Estimated minutes; null clears the estimate. */
  duration?: number | null;
  repeat?: NonNullable<Task['repeat']> | null;
  customFields?: Record<string, unknown>;
}

export interface TaskDetailContentProps {
  task: Task;
  onUpdate: (taskId: string, data: TaskUpdateData) => void;
  availableAssignees: string[] | { id: string; name: string; avatar?: string }[];
  availableCompanies: { id: string; name: string; avatar?: string }[];
  /**
   * When provided, the company field becomes a CRM "record" picker offering
   * people next to companies (CRM tasks link to either).
   */
  availablePeople?: { id: string; name: string; avatar?: string }[];
  /** Opens the linked company/person panel; shows an "open" button next to the record. */
  onOpenRecord?: (type: 'company' | 'person', id: string) => void;
  /** Clicking an assignee calls this with their user id (e.g. to open their panel). */
  onOpenAssignee?: (userId: string) => void;
  availableLabels?: { id: string; name: string; color: string }[];
  onCreateLabel?: (data: { name: string; color: string }) => Promise<{ id: string; name: string; color: string } | null>;
  /** Persists the time estimate (minutes, null clears it). The "Time estimate" row only renders when provided. */
  onDurationChange?: (minutes: number | null) => void;
  projectId?: string;
  taskId?: string;
  attachments?: TaskAttachment[];
  /**
   * Legacy wholesale-array callback (writes the full list). Still used by any
   * consumer that stores attachments as a blob. Prefer the explicit
   * add/remove callbacks below, which back attachments with real `files` rows
   * (weldsuite-documentation/plans/custom-fields-blob-extraction.md).
   */
  onAttachmentsChange?: (attachments: TaskAttachment[]) => void;
  /** Persist one just-uploaded attachment (creates a files row). Takes precedence over onAttachmentsChange. */
  onAttachmentAdd?: (attachment: TaskAttachment) => void | Promise<void>;
  /** Remove one attachment by id (soft-deletes its files row). Takes precedence over onAttachmentsChange. */
  onAttachmentRemove?: (attachmentId: string) => void | Promise<void>;
  comments?: TaskComment[];
  onAddComment?: (content: string) => void;
  onUpdateComment?: (commentId: string, content: string) => void;
  onDeleteComment?: (commentId: string) => void;
  currentUserId?: string;
  // Subtasks
  subtasks?: SubtaskItem[];
  onCreateSubtask?: (title: string) => void;
  onToggleSubtask?: (subtaskId: string, currentStatus: string) => void;
  onNavigateToTask?: (taskId: string) => void;
  parentTask?: { id: string; title: string; status?: string } | null;
  /** The open task's ancestors, root first (last = direct parent). Wins over `parentTask`. */
  ancestorTasks?: { id: string; title: string; status?: string }[];
  // Dependencies
  dependencyTasks?: DependencyTask[];
  blockingTasks?: DependencyTask[];
  allProjectTasks?: DependencyTask[];
  onAddDependency?: (targetTaskId: string, type: 'blocks' | 'blockedBy') => void;
  onRemoveDependency?: (targetTaskId: string, type: 'blocks' | 'blockedBy') => void;
  hiddenFields?: string[];
  /**
   * Field ids shown regardless of the user's saved field-visibility
   * preference. Used for fields that are the point of the task in some
   * contexts (e.g. the CRM record link on a CRM task).
   */
  alwaysShowFields?: string[];
  /**
   * Persist the task's full customFields map. When given, the workspace's
   * task custom fields (Settings › Custom Fields › Tasks) render as rows in
   * the Details list.
   */
  onSaveCustomFields?: (next: Record<string, unknown>) => Promise<void>;
  /** Rows a delivery approach adds to the Details list (Type, Epic, Sprint, Story points), right after Status. */
  agileFields?: React.ReactNode;
  /** Sections a delivery approach adds below the Details list (Acceptance criteria, Definition of Done). */
  agileSections?: React.ReactNode;
}

type RelativeTimeLabels = TranslationsType['common']['agents']['relativeTime'];

/** Where a project task's label settings live; tasks without a project have none. */
function projectSettingsHref(projectId: string | undefined): string | undefined {
  return projectId ? `/weldflow/project/${projectId}/settings` : undefined;
}

function formatRelativeTime(dateStr: string | null, labels: RelativeTimeLabels): string {
  if (!dateStr) return '';
  const date = new Date(dateStr);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 1) return labels.justNow;
  if (diffMins < 60) return labels.minutesAgo.replace('{count}', String(diffMins));
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return labels.hoursAgo.replace('{count}', String(diffHours));
  const diffDays = Math.floor(diffHours / 24);
  return labels.daysAgo.replace('{count}', String(diffDays));
}

function GithubIssueBadge({ task }: Readonly<{ task: Task }>) {
  const t = useI18n().t.settings;
  const relativeTime = useI18n().t.common.agents.relativeTime;
  const github = t.integrations.github;

  const issueNumber = task.githubIssueNumber;
  const repoLinkId = task.githubRepoLinkId;
  const { data: linkedReposResult } = useLinkedRepos();
  const linkedRepos = linkedReposResult?.data ?? [];
  const repoLink = linkedRepos.find((r) => r.id === repoLinkId);

  const issueUrl = repoLink
    ? `https://github.com/${repoLink.repoFullName}/issues/${issueNumber}`
    : null;

  const lastSynced = repoLink?.lastSyncedAt ? formatRelativeTime(repoLink.lastSyncedAt, relativeTime) : null;

  return (
    <div className="flex items-center gap-3">
      <div className="flex items-center gap-2 w-32 flex-shrink-0">
        <Github className="h-4 w-4 text-muted-foreground" />
        <span className="text-sm text-muted-foreground">{github.title}</span>
      </div>
      <div className="flex-1 h-8 text-sm rounded-md px-2 -mx-2 flex items-center">
        {issueUrl ? (
          <a
            href={issueUrl}
            target="_blank"
            rel="noopener noreferrer"
            title={lastSynced ? `${github.taskDetail.lastSynced}: ${lastSynced}` : undefined}
            className="flex items-center gap-1.5 text-sm text-foreground hover:text-primary transition-colors group"
          >
            <span className="font-medium">
              {repoLink?.repoFullName}#{issueNumber}
            </span>
            <ExternalLink className="h-3 w-3 opacity-0 group-hover:opacity-100 transition-opacity" />
          </a>
        ) : (
          <span className="text-muted-foreground">
            #{issueNumber}
          </span>
        )}
        {lastSynced && (
          <span className="ml-2 text-xs text-muted-foreground">
            · {github.taskDetail.lastSynced}: {lastSynced}
          </span>
        )}
      </div>
    </div>
  );
}

/** Whether two repeat rules mean the same thing (custom rules compare interval + unit). */
function isSameRepeat(a: NonNullable<Task['repeat']> | null, b: NonNullable<Task['repeat']> | null): boolean {
  if (!a || !b) return a === b;
  if (a.frequency !== b.frequency) return false;
  if (a.frequency !== 'custom') return true;
  return (a.interval ?? 1) === (b.interval ?? 1) && (a.unit ?? 'days') === (b.unit ?? 'days');
}

function formatRepeat(
  repeat: Task['repeat'],
  t: (path: string, params?: Record<string, unknown>) => string,
  repeatLabels: Record<string, string>,
) {
  if (!repeat) return null;
  if (repeat.frequency === 'custom' && repeat.interval && repeat.unit) {
    return t('sweep.shared.everyIntervalUnit', { interval: repeat.interval, unit: repeat.unit });
  }
  return repeatLabels[repeat.frequency] || repeat.frequency;
}

function getFileIcon(fileName: string) {
  const ext = fileName.split('.').pop()?.toLowerCase();
  if (['jpg', 'jpeg', 'png', 'gif', 'svg', 'webp'].includes(ext || '')) return FileImage;
  if (['mp4', 'avi', 'mov', 'wmv', 'flv', 'webm'].includes(ext || '')) return FileVideo;
  if (['pdf', 'doc', 'docx', 'txt', 'rtf', 'odt'].includes(ext || '')) return FileText;
  return File;
}

function isPreviewable(fileName: string): 'image' | 'video' | 'pdf' | null {
  const ext = fileName.split('.').pop()?.toLowerCase();
  if (['jpg', 'jpeg', 'png', 'gif', 'svg', 'webp'].includes(ext || '')) return 'image';
  if (['mp4', 'webm', 'mov'].includes(ext || '')) return 'video';
  if (ext === 'pdf') return 'pdf';
  return null;
}

function formatFileSize(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${Math.round((bytes / Math.pow(k, i)) * 100) / 100} ${sizes[i]}`;
}

function PriorityField({ task, onUpdate }: Readonly<{ task: Task; onUpdate: (taskId: string, data: TaskUpdateData) => void }>) {
  const t = useTranslations();
  const priorityLabels = useTaskPriorityLabels(t);
  const [open, setOpen] = useState(false);
  const pick = (priority: PickablePriority) => {
    setOpen(false);
    onUpdate(task.id, { priority });
  };
  return (
    <div className="flex items-center gap-3">
      <div className="flex items-center gap-2 w-32 flex-shrink-0">
        <Flag className="h-4 w-4 text-muted-foreground" />
        <span className="text-sm text-muted-foreground">{t('sweep.shared.priority')}</span>
      </div>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="ghost" className="h-8 px-0 text-sm text-left cursor-pointer inline-flex items-center self-start group/field hover:bg-transparent dark:hover:bg-transparent">
            {task.priority ? (
              <span className={cn(
                "inline-flex items-center h-[22px] px-2 rounded text-[12px] font-medium leading-none ring-1 ring-transparent group-hover/field:ring-gray-300 dark:group-hover/field:ring-gray-600 transition-shadow",
                priorityConfig[task.priority]?.color,
              )}>
                {priorityLabels[task.priority]}
              </span>
            ) : (
              <span className="text-muted-foreground group-hover/field:underline">{t('sweep.shared.setPriority')}</span>
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-48 p-0" align="start" onOpenAutoFocus={focusPickerList}>
          <Command className="outline-hidden">
            <CommandList>
              <CommandGroup>
                {PRIORITY_CHOICES.map((key) => (
                  <CommandItem
                    key={key}
                    value={key}
                    onSelect={() => pick(key)}
                  >
                    {priorityLabels[key]}
                    <PickerCheck selected={task.priority === key} />
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function DueDateField({ task, onUpdate }: Readonly<{ task: Task; onUpdate: (taskId: string, data: TaskUpdateData) => void }>) {
  const taskDates = useTaskDates();
  const t = useTranslations();
  return (
    <div className="flex items-center gap-3">
      <div className="flex items-center gap-2 w-32 flex-shrink-0">
        <CalendarIcon className="h-4 w-4 text-muted-foreground" />
        <span className="text-sm text-muted-foreground">{t('sweep.shared.dueDate')}</span>
      </div>
      <Popover>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            className="h-8 text-sm text-left rounded-md px-[5px] -mx-[5px] cursor-pointer inline-flex items-center self-start group/field transition-colors hover:bg-transparent dark:hover:bg-transparent"
          >
            {task.dueDate ? (
              <span className={cn(
                "font-normal tabular-nums group-hover/field:underline",
                task.dueDate < startOfDay(taskDates.now()) && task.status !== 'done' && "text-red-600 dark:text-red-400"
              )}>
                {format(task.dueDate, 'MMM d, yyyy')}
              </span>
            ) : (
              <span className="text-muted-foreground group-hover/field:underline">{t('sweep.shared.setDueDate')}</span>
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="start">
          <Calendar
            mode="single"
            selected={task.dueDate}
            onSelect={(date) => onUpdate(task.id, { dueDate: date ?? null })}
            autoFocus
          />
          {task.dueDate && (
            <Command className="h-auto rounded-none border-t">
              <CommandList>
                <CommandGroup>
                  <CommandItem onSelect={() => onUpdate(task.id, { dueDate: null })}>
                    <CalendarX />
                    {t('sweep.shared.noDate')}
                  </CommandItem>
                </CommandGroup>
              </CommandList>
            </Command>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}

function ScheduledSlotField({ task }: Readonly<{ task: Task }>) {
  const t = useTranslations();
  const scheduledStart = task.scheduledStart
    ? new Date(task.scheduledStart)
    : null;
  const scheduledEnd = task.scheduledEnd
    ? new Date(task.scheduledEnd)
    : null;
  const autoScheduled = task.autoScheduled;
  if (!scheduledStart) return null;
  let display = format(scheduledStart, 'MMM d, HH:mm');
  if (scheduledEnd) {
    const sameDay = scheduledStart.toDateString() === scheduledEnd.toDateString();
    display = sameDay
      ? `${display}–${format(scheduledEnd, 'HH:mm')}`
      : `${display} – ${format(scheduledEnd, 'MMM d, HH:mm')}`;
  }
  return (
    <div className="flex items-center gap-3">
      <div className="flex items-center gap-2 w-32 flex-shrink-0">
        <Clock className="h-4 w-4 text-muted-foreground" />
        <span className="text-sm text-muted-foreground">{t('sweep.shared.scheduled')}</span>
      </div>
      <div className="h-8 inline-flex items-center gap-2 text-sm">
        <span className="tabular-nums">{display}</span>
        {autoScheduled === false && (
          <span
            className="inline-flex items-center gap-1 text-xs text-muted-foreground"
            title={t('sweep.shared.pinnedAutoSchedulingOffTitle')}
          >
            <Pin className="h-3 w-3" />
            {t('sweep.shared.pinned')}
          </span>
        )}
        {autoScheduled === true && (
          <span
            className="inline-flex items-center gap-1 text-xs text-muted-foreground"
            title={t('sweep.shared.autoScheduledTitle')}
          >
            <Sparkles className="h-3 w-3" />
            {t('sweep.shared.auto')}
          </span>
        )}
      </div>
    </div>
  );
}

function AssigneesField({
  task,
  onUpdate,
  availableAssignees,
  onOpenAssignee,
}: Readonly<{
  task: Task;
  onUpdate: (taskId: string, data: TaskUpdateData) => void;
  availableAssignees: TaskDetailContentProps['availableAssignees'];
  onOpenAssignee: TaskDetailContentProps['onOpenAssignee'];
}>) {
  const t = useTranslations();
  return (
    <div className="flex items-start gap-3 group/assignees">
      <div className="flex items-center gap-2 w-32 flex-shrink-0 h-8">
        <User className="h-4 w-4 text-muted-foreground" />
        <span className="text-sm text-muted-foreground">{t('sweep.shared.assignees')}</span>
      </div>
      <div className="flex-1 min-w-0">
        {/* Single trigger — clicking anywhere on the assignees area
            opens the picker. Matches the Status/Priority/Labels pattern.
            Assignees are removed from the picker (toggle or "Clear all"). */}
        <Popover>
          <PopoverTrigger asChild>
            <div
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.currentTarget.click();
                }
              }}
              className="text-sm cursor-pointer flex items-start justify-between gap-2 self-start min-h-8 outline-none focus-visible:ring-2 focus-visible:ring-ring w-full group/field"
            >
              {(task.assignees && task.assignees.length > 0) || task.assignee ? (
                <>
                  {/* Each assignee is a 32px line, so the first one sits on the
                      same centre line as the "Assignees" label. */}
                  <div className="flex flex-col min-w-0">
                    {(task.assignees || (task.assignee ? [task.assignee] : [])).map((a) => {
                      const content = (
                        <>
                          <AssigneeAvatar id={a.id} name={a.name} avatar={a.avatar} className="size-[18px]" />
                          <span className="text-sm text-gray-600 dark:text-muted-foreground truncate max-w-[150px] group-hover/assignee:underline">
                            {a.name}
                          </span>
                        </>
                      );
                      const assigneeId = a.id;
                      // With an id and a handler the assignee is its own
                      // button that opens that person; it stops the click so
                      // the surrounding trigger doesn't also open the picker.
                      return onOpenAssignee && assigneeId ? (
                        <button
                          key={assigneeId}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenAssignee(assigneeId);
                          }}
                          onKeyDown={(e) => e.stopPropagation()}
                          className="group/assignee flex h-8 items-center gap-2 self-start cursor-pointer rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {content}
                        </button>
                      ) : (
                        <div key={a.id || a.name} className="flex h-8 items-center gap-2">
                          {content}
                        </div>
                      );
                    })}
                  </div>
                  <span
                    className="mt-1 inline-flex items-center justify-center h-6 w-6 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-[opacity,color,background-color] flex-shrink-0 opacity-0 group-hover/field:opacity-100"
                    aria-label={t('sweep.shared.addAssignee')}
                  >
                    <Plus className="h-4 w-4" />
                  </span>
                </>
              ) : (
                <span className="text-muted-foreground group-hover/field:underline">{t('sweep.shared.addAssignee')}</span>
              )}
            </div>
          </PopoverTrigger>
          <PopoverContent className="w-64 p-0" align="start">
            <Command>
              <CommandInput placeholder={t('sweep.shared.searchAssigneesPlaceholder')} />
              <CommandList className="max-h-none overflow-visible">
                <PickerScrollArea>
                  <CommandEmpty>{t('sweep.shared.noAssigneesFound')}</CommandEmpty>
                  <CommandGroup>
                    {availableAssignees.map((item) => {
                      const id = typeof item === 'string' ? item : item.id;
                      const name = typeof item === 'string' ? item : item.name;
                      const avatar = typeof item === 'string' ? undefined : item.avatar;
                      const current = task.assignees || (task.assignee ? [task.assignee] : []);
                      const isSelected = current.some((a) => a.id === id || a.name === name);
                      return (
                        <CommandItem
                          key={id}
                          value={name}
                          onSelect={() => {
                            if (isSelected) {
                              const updated = current.filter((a) => (a.id || a.name) !== id && a.name !== name);
                              onUpdate(task.id, { assignees: updated.length > 0 ? updated : null });
                            } else {
                              onUpdate(task.id, { assignees: [...current, { id, name, avatar }] });
                            }
                          }}
                        >
                          <AssigneeAvatar id={id} name={name} avatar={avatar} />
                          <span className="truncate">{name}</span>
                          <PickerCheck selected={isSelected} />
                        </CommandItem>
                      );
                    })}
                  </CommandGroup>
                </PickerScrollArea>
                {((task.assignees && task.assignees.length > 0) || task.assignee) && (
                  <PickerFooter>
                    <ClearPickerItem
                      label={t('sweep.shared.clearAll')}
                      onSelect={() => onUpdate(task.id, { assignees: null })}
                    />
                  </PickerFooter>
                )}
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}

// The comments/create-label props below are accepted for prop-contract
// parity with long-standing callers (task-panel.tsx, weldflow/*,
// welddrive/*, …) that still pass a comments/labels API — this component no
// longer renders that UI itself (comments moved to the sibling `<TaskChat>`),
// so the bindings go unread here.
/* eslint-disable @typescript-eslint/no-unused-vars */
export function TaskDetailContent({
  task,
  onUpdate,
  availableAssignees,
  availableCompanies,
  availablePeople,
  onOpenRecord,
  onOpenAssignee,
  availableLabels = [],
  onCreateLabel,
  onDurationChange,
  projectId,
  taskId,
  attachments = [],
  onAttachmentsChange,
  onAttachmentAdd,
  onAttachmentRemove,
  comments = [],
  onAddComment,
  onUpdateComment,
  onDeleteComment,
  currentUserId,
  subtasks = [],
  onCreateSubtask,
  onToggleSubtask,
  onNavigateToTask,
  parentTask,
  ancestorTasks,
  dependencyTasks = [],
  blockingTasks = [],
  allProjectTasks = [],
  onAddDependency,
  onRemoveDependency,
  hiddenFields,
  alwaysShowFields,
  onSaveCustomFields,
  agileFields,
  agileSections,
}: Readonly<TaskDetailContentProps>) {
/* eslint-enable @typescript-eslint/no-unused-vars */
  const t = useTranslations();
  const { statusOptions, statusPill, formatHistoryValue } = useTaskStatusOptions(t, task, projectId);
  const repeatLabels = useTaskRepeatLabels(t);
  const [statusOpen, setStatusOpen] = useState(false);
  const {
    isFieldVisible: isFieldVisibleBase,
    fields,
    fieldVisibility,
    toggleField,
    resetToDefaults,
  } = useDrawerFieldVisibility('task-detail');
  const isFieldVisible = useCallback(
    (fieldId: string) => {
      if (hiddenFields?.includes(fieldId)) return false;
      if (alwaysShowFields?.includes(fieldId)) return true;
      return isFieldVisibleBase(fieldId);
    },
    [hiddenFields, alwaysShowFields, isFieldVisibleBase]
  );
  // Repeat popover open state (controlled so we can close it after a preset
  // / Clear click, while keeping it open for Custom interval/unit tweaks).
  const [repeatPopoverOpen, setRepeatPopoverOpen] = useState(false);
  // Task updates are not optimistic (the panel re-renders when the server
  // answers), so the repeat picker works on a local copy of the rule: picking
  // "Custom" shows its fields at once and typing an interval doesn't wait on
  // the network. The copy is dropped as soon as the server value matches it,
  // or after a few seconds if it never does (a failed save).
  const [repeatDraft, setRepeatDraft] = useState<{ value: NonNullable<Task['repeat']> | null } | null>(null);
  const repeat = repeatDraft ? repeatDraft.value : (task.repeat ?? null);
  const pendingRepeatCommit = useRef<{ timer: ReturnType<typeof setTimeout>; run: () => void } | null>(null);
  const applyRepeat = useCallback(
    (next: NonNullable<Task['repeat']> | null, debounce = false) => {
      setRepeatDraft({ value: next });
      if (pendingRepeatCommit.current) clearTimeout(pendingRepeatCommit.current.timer);
      const run = () => {
        pendingRepeatCommit.current = null;
        onUpdate(task.id, { repeat: next });
      };
      if (debounce) pendingRepeatCommit.current = { timer: setTimeout(run, 400), run };
      else run();
    },
    [onUpdate, task.id],
  );
  useEffect(() => {
    if (repeatDraft && isSameRepeat(repeatDraft.value, task.repeat ?? null)) setRepeatDraft(null);
  }, [repeatDraft, task.repeat]);
  useEffect(() => {
    if (!repeatDraft) return;
    const timer = setTimeout(() => setRepeatDraft(null), 8000);
    return () => clearTimeout(timer);
  }, [repeatDraft]);
  // Switching task: forget the local copy. Unmounting: send a still-pending edit.
  useEffect(() => {
    setRepeatDraft(null);
  }, [task.id]);
  useEffect(
    () => () => {
      if (!pendingRepeatCommit.current) return;
      clearTimeout(pendingRepeatCommit.current.timer);
      pendingRepeatCommit.current.run();
    },
    [],
  );
  // Labels picker is controlled so "Create label" can close it and hand over
  // to the create-label dialog.
  const [labelsPopoverOpen, setLabelsPopoverOpen] = useState(false);
  const labelsButtonRef = useRef<HTMLButtonElement>(null);
  const [createLabelOpen, setCreateLabelOpen] = useState(false);
  // Company picker — controlled so it can close after a pick or a clear.
  const [companyPopoverOpen, setCompanyPopoverOpen] = useState(false);
  const changeRecordButtonRef = useRef<HTMLButtonElement>(null);
  const isRecordPicker = availablePeople !== undefined;
  // The record picker's copy: "record" wording on CRM tasks, "customer" otherwise.
  const recordText = (recordKey: Parameters<typeof t>[0], customerKey: Parameters<typeof t>[0]) =>
    t(isRecordPicker ? recordKey : customerKey);
  // The record currently linked to the task: a company or a person.
  const linkedRecord = useMemo(() => {
    if (task.linkedCompany) return { ...task.linkedCompany, type: 'company' as const };
    if (task.linkedPerson) return { ...task.linkedPerson, type: 'person' as const };
    return null;
  }, [task.linkedCompany, task.linkedPerson]);
  // The task's labels, resolved against the workspace's label list.
  const resolvedTaskLabels = (task.labels ?? [])
    .map((labelId) => availableLabels.find((l) => l.id === labelId))
    .filter((l): l is NonNullable<typeof l> => !!l);
  // Same avatar component, name style and hover underline as the Assignees
  // row, so the two rows are identical (size, rounding, colored fallback).
  const linkedRecordChip = linkedRecord ? (
    <>
      <RecordAvatar
        id={linkedRecord.id}
        name={linkedRecord.name}
        avatar={linkedRecord.avatar}
        className="size-[18px]"
      />
      <span className="text-sm font-normal text-gray-600 dark:text-muted-foreground truncate max-w-[150px] group-hover/recordlink:underline">
        {linkedRecord.name}
      </span>
    </>
  ) : null;
  const [previewAttachment, setPreviewAttachment] = useState<TaskAttachment | null>(null);
  // Escape closes the attachment preview overlay.
  useEffect(() => {
    if (!previewAttachment) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPreviewAttachment(null);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [previewAttachment]);
  const [activeTab, setActiveTab] = useState('details');
  const [attachmentsCollapsed, setAttachmentsCollapsed] = useState(attachments.length === 0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const tabs: PageTab[] = [
    { id: 'details', label: t('sweep.shared.details'), icon: ChartNoAxesGantt },
    ...(taskId ? [{ id: 'history', label: t('sweep.shared.history'), icon: History }] : []),
  ];
  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;

  const { uploadFile, isUploading, progress, currentFileName } = useFileUpload({
    folder: 'projects',
    entityType: 'task',
    entityId: taskId,
    onError: (error) => toast.error(error),
  });

  const handleFiles = useCallback(async (files: FileList | null) => {
    // Accept either the explicit files-backed add callback or the legacy
    // wholesale-array one; do nothing if neither is wired.
    if (!files || (!onAttachmentAdd && !onAttachmentsChange)) return;

    const fileArray = Array.from(files);
    for (const file of fileArray) {
      if (file.size > 25 * 1024 * 1024) {
        toast.error(t('sweep.shared.fileSizeExceedsLimit', { name: file.name, limit: '25MB' }));
        continue;
      }
      const result = await uploadFile(file);
      if (result) {
        const newAttachment: TaskAttachment = {
          id: result.id,
          fileName: result.fileName,
          fileKey: result.fileKey,
          fileSize: result.fileSize,
          mimeType: result.mimeType,
          url: result.url,
        };
        if (onAttachmentAdd) {
          await onAttachmentAdd(newAttachment);
        } else {
          onAttachmentsChange?.([...attachmentsRef.current, newAttachment]);
        }
      }
    }
  }, [onAttachmentAdd, onAttachmentsChange, uploadFile, t]);

  const handleRemoveAttachment = useCallback((attachmentId: string) => {
    if (onAttachmentRemove) {
      void onAttachmentRemove(attachmentId);
      return;
    }
    if (!onAttachmentsChange) return;
    onAttachmentsChange(attachments.filter(a => a.id !== attachmentId));
  }, [attachments, onAttachmentRemove, onAttachmentsChange]);


  return (
    <div className="overflow-hidden min-w-0" style={{ overflowX: 'hidden' }}>
      {/* Tabs — padding lives on the inner flex so the bottom border extends
          edge-to-edge across the whole panel width. The field-visibility
          settings gear lives on the far right of this row. */}
      <PageTabs
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        className="border-border"
        innerClassName="px-4"
      >
        <div className="ml-auto flex items-center pb-1">
          <DrawerFieldSettings
            fields={fields}
            fieldVisibility={fieldVisibility}
            onToggle={toggleField}
            onReset={resetToDefaults}
            label={t('sweep.shared.taskFields')}
          />
        </div>
      </PageTabs>

      {/* Tab content */}
      <div className="p-4">

      {/* Details Tab */}
      {activeTab === 'details' && (
        <div>
          <div className="space-y-1">
          {/* Task number — human-friendly identifier, click to copy */}
          {task.number != null && isFieldVisible('number') && (
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 w-32 flex-shrink-0">
              <Hash className="h-4 w-4 text-muted-foreground" />
              <span className="text-sm text-muted-foreground">{t('sweep.shared.taskNumber')}</span>
            </div>
            <div className="flex h-8 items-center">
              <TaskNumberBadge number={task.number} className="h-[18px] py-0" />
            </div>
          </div>
          )}

          {/* Status */}
          {isFieldVisible('status') && (
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 w-32 flex-shrink-0">
              <CircleDot className="h-4 w-4 text-muted-foreground" />
              <span className="text-sm text-muted-foreground">{t('sweep.shared.status')}</span>
            </div>
            <Popover open={statusOpen} onOpenChange={setStatusOpen}>
              <PopoverTrigger asChild>
                <Button variant="ghost" className="h-8 min-w-0 shrink justify-start px-0 text-sm text-left cursor-pointer inline-flex items-center self-start group/field hover:bg-transparent dark:hover:bg-transparent">
                  <span className={cn(
                    "inline-block min-w-0 truncate h-[22px] px-2 rounded text-[12px] font-medium leading-[22px] ring-1 ring-transparent group-hover/field:ring-gray-300 dark:group-hover/field:ring-gray-600 transition-shadow",
                    statusPill.color,
                  )}>
                    {statusPill.label}
                  </span>
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-48 p-0" align="start" onOpenAutoFocus={focusPickerList}>
                <Command className="outline-hidden">
                  <CommandList>
                    <CommandGroup>
                      {statusOptions.map((option) => (
                        <CommandItem
                          key={option.key}
                          value={option.value}
                          onSelect={() => {
                            setStatusOpen(false);
                            onUpdate(task.id, option.update);
                          }}
                        >
                          {option.label}
                          <PickerCheck selected={option.selected} />
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          </div>
          )}

          {agileFields}

          {/* Priority */}
          {isFieldVisible('priority') && (
          <PriorityField task={task} onUpdate={onUpdate} />
          )}

          {/* Due Date */}
          {isFieldVisible('dueDate') && (
          <DueDateField task={task} onUpdate={onUpdate} />
          )}

          {/* Scheduled slot — read-only, sourced from the linked calendar event.
              Shown only when the task has actually been auto-scheduled or
              manually pinned to a time. */}
          <ScheduledSlotField task={task} />

          {/* Assignees (multi-select) */}
          {isFieldVisible('assignee') && (
          <AssigneesField task={task} onUpdate={onUpdate} availableAssignees={availableAssignees} onOpenAssignee={onOpenAssignee} />
          )}

          {/* Company (or CRM record: company / person) */}
          {isFieldVisible('company') && (
          <div className="group/record flex items-center gap-3">
            <div className="flex items-center gap-2 w-32 flex-shrink-0">
              <Building className="h-4 w-4 text-muted-foreground" />
              <span className="text-sm text-muted-foreground">{recordText('sweep.shared.record', 'sweep.shared.customer')}</span>
            </div>
            <Popover open={companyPopoverOpen} onOpenChange={setCompanyPopoverOpen}>
              {linkedRecord && onOpenRecord ? (
                // Clicking a linked record opens it; the picker moves to a
                // hover-only + at the row's right edge (as on Assignees) so the
                // record can still be changed or cleared. The record is the
                // anchor, so the picker opens under it. The + is a plain button
                // rather than a PopoverTrigger: Radix mispositions the content
                // (top-left of the viewport) when a Trigger and a separate
                // Anchor are mounted together.
                <>
                  <PopoverAnchor asChild>
                    <button
                      type="button"
                      title={t('sweep.shared.openRecord')}
                      onClick={() => onOpenRecord(linkedRecord.type, linkedRecord.id)}
                      className="group/recordlink flex h-8 items-center gap-2 self-start cursor-pointer rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {linkedRecordChip}
                    </button>
                  </PopoverAnchor>
                  <Button
                    ref={changeRecordButtonRef}
                    variant="ghost"
                    size="icon"
                    className="ml-auto h-6 w-6 flex-shrink-0 rounded-md text-muted-foreground opacity-0 transition-[opacity,color,background-color] hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover/record:opacity-100"
                    aria-label={t('sweep.shared.changeRecord')}
                    title={t('sweep.shared.changeRecord')}
                    aria-haspopup="dialog"
                    aria-expanded={companyPopoverOpen}
                    onClick={() => setCompanyPopoverOpen((open) => !open)}
                  >
                    <Plus className="h-4 w-4" />
                  </Button>
                </>
              ) : (
                <PopoverTrigger asChild>
                  <Button
                    variant="ghost"
                    className="h-8 text-sm text-left rounded-md px-[5px] -mx-[5px] cursor-pointer inline-flex items-center self-start gap-2 group/field group/recordlink transition-colors hover:bg-transparent dark:hover:bg-transparent"
                  >
                    {linkedRecordChip ?? (
                      <span className="text-muted-foreground group-hover/field:underline">{recordText('sweep.shared.setRecord', 'sweep.shared.setCustomer')}</span>
                    )}
                  </Button>
                </PopoverTrigger>
              )}
              <PopoverContent
                className="w-64 p-0"
                align="start"
                // A press on the + is "outside" the content; let its own click
                // toggle the picker instead of closing and reopening it.
                onInteractOutside={(event) => {
                  if (changeRecordButtonRef.current?.contains(event.target as Node)) event.preventDefault();
                }}
              >
                <Command>
                  <CommandInput
                    placeholder={recordText('sweep.shared.searchRecordPlaceholder', 'sweep.shared.searchCustomerPlaceholder')}
                  />
                  <CommandList className="max-h-none overflow-visible">
                    <PickerScrollArea>
                      <CommandEmpty>
                        {recordText('sweep.shared.noRecordFound', 'sweep.shared.noCustomerFound')}
                      </CommandEmpty>
                      {availableCompanies.length > 0 && (
                        <CommandGroup heading={isRecordPicker ? t('sweep.shared.recordCompanies') : undefined}>
                          {availableCompanies.map((company) => (
                            <CommandItem
                              key={`company-${company.id}`}
                              value={`${company.name} ${company.id}`}
                              onSelect={() => {
                                onUpdate(task.id, { linkedCompany: company });
                                setCompanyPopoverOpen(false);
                              }}
                            >
                              <RecordAvatar id={company.id} name={company.name} avatar={company.avatar} />
                              <span className="truncate">{company.name}</span>
                              <PickerCheck selected={task.linkedCompany?.id === company.id} />
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      )}
                      {availablePeople && availablePeople.length > 0 && (
                        <CommandGroup heading={t('sweep.shared.recordPeople')}>
                          {availablePeople.map((person) => (
                            <CommandItem
                              key={`person-${person.id}`}
                              value={`${person.name} ${person.id}`}
                              onSelect={() => {
                                onUpdate(task.id, { linkedPerson: person });
                                setCompanyPopoverOpen(false);
                              }}
                            >
                              <RecordAvatar id={person.id} name={person.name} avatar={person.avatar} />
                              <span className="truncate">{person.name}</span>
                              <PickerCheck selected={task.linkedPerson?.id === person.id} />
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      )}
                    </PickerScrollArea>
                    {linkedRecord && (
                      <PickerFooter>
                        <ClearPickerItem
                          label={t('sweep.shared.clear')}
                          onSelect={() => {
                            onUpdate(task.id, linkedRecord.type === 'person' ? { linkedPerson: null } : { linkedCompany: null });
                            setCompanyPopoverOpen(false);
                          }}
                        />
                      </PickerFooter>
                    )}
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          </div>
          )}

          {/* Time estimate (minutes) */}
          {isFieldVisible('duration') && onDurationChange && (
            <TaskDurationField duration={task.duration} onChange={onDurationChange} />
          )}

          {/* Labels */}
          {isFieldVisible('labels') && (
          <div className="flex items-start gap-3">
            <div className="flex items-center gap-2 w-32 flex-shrink-0 h-8">
              <Tag className="h-4 w-4 text-muted-foreground" />
              <span className="text-sm text-muted-foreground">{t('sweep.shared.labels')}</span>
            </div>
            <Popover open={labelsPopoverOpen} onOpenChange={setLabelsPopoverOpen}>
              {resolvedTaskLabels.length === 0 ? (
                <PopoverTrigger asChild>
                  <Button
                    variant="ghost"
                    className="h-8 text-sm text-left rounded-md px-[5px] -mx-[5px] cursor-pointer inline-flex items-center self-start group/field transition-colors hover:bg-transparent dark:hover:bg-transparent"
                  >
                    <span className="text-muted-foreground group-hover/field:underline">{t('sweep.shared.setLabels')}</span>
                  </Button>
                </PopoverTrigger>
              ) : (
                // The labels themselves are not clickable; only the + (shown
                // on hover, as on Assignees) opens the picker. The labels are
                // the anchor so the picker opens under them, and the + is a
                // plain button rather than a PopoverTrigger: Radix mispositions
                // the content when a Trigger and a separate Anchor are mounted
                // together.
                <div className="flex flex-1 min-w-0 items-start justify-between gap-2 min-h-8 group/field">
                  <PopoverAnchor asChild>
                    <div className="flex min-w-0 flex-wrap items-center gap-1 py-[5px]">
                      {resolvedTaskLabels.map((label) => (
                        <span
                          key={label.id}
                          className="inline-flex items-center h-[22px] px-2 rounded text-[12px] font-medium leading-none"
                          style={{
                            backgroundColor: resolveLabelHex(label.color),
                            color: readableLabelTextColor(label.color),
                          }}
                        >
                          {label.name}
                        </span>
                      ))}
                    </div>
                  </PopoverAnchor>
                  <Button
                    ref={labelsButtonRef}
                    variant="ghost"
                    size="icon"
                    className={cn(
                      'mt-1 h-6 w-6 flex-shrink-0 rounded-md text-muted-foreground opacity-0 transition-[opacity,color,background-color] hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover/field:opacity-100',
                      labelsPopoverOpen && 'opacity-100',
                    )}
                    aria-label={t('sweep.shared.setLabels')}
                    title={t('sweep.shared.setLabels')}
                    aria-haspopup="dialog"
                    aria-expanded={labelsPopoverOpen}
                    onClick={() => setLabelsPopoverOpen((open) => !open)}
                  >
                    <Plus className="h-4 w-4" />
                  </Button>
                </div>
              )}
              <PopoverContent
                className="w-56 p-0"
                align="start"
                onOpenAutoFocus={focusPickerList}
                // A press on the + is "outside" the content; let its own click
                // toggle the picker instead of closing and reopening it.
                onInteractOutside={(event) => {
                  if (labelsButtonRef.current?.contains(event.target as Node)) event.preventDefault();
                }}
              >
                <LabelsMenu
                  task={task}
                  availableLabels={availableLabels}
                  onUpdate={onUpdate}
                  settingsHref={projectSettingsHref(projectId)}
                  onRequestCreate={
                    onCreateLabel
                      ? () => {
                          setLabelsPopoverOpen(false);
                          setCreateLabelOpen(true);
                        }
                      : undefined
                  }
                />
              </PopoverContent>
            </Popover>
            {onCreateLabel && (
              <CreateLabelDialog
                open={createLabelOpen}
                onOpenChange={setCreateLabelOpen}
                onCreate={async (data) => {
                  const created = await onCreateLabel(data);
                  if (!created) return false;
                  // The user came here to label this task, so apply it.
                  onUpdate(task.id, { labels: [...(task.labels ?? []), created.id] });
                  return true;
                }}
              />
            )}
          </div>
          )}

          {/* Repeat */}
          {isFieldVisible('repeat') && (
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 w-32 flex-shrink-0">
              <Repeat2 className="h-4 w-4 text-muted-foreground" />
              <span className="text-sm text-muted-foreground">{t('sweep.shared.repeat')}</span>
            </div>
            <Popover open={repeatPopoverOpen} onOpenChange={setRepeatPopoverOpen}>
              <PopoverTrigger asChild>
                <Button
                  variant="ghost"
                  className="h-8 text-sm text-left rounded-md px-[5px] -mx-[5px] cursor-pointer inline-flex items-center self-start group/field transition-colors hover:bg-transparent dark:hover:bg-transparent"
                >
                  {repeat ? (
                    <span className="text-indigo-600 dark:text-indigo-400 group-hover/field:underline">
                      {formatRepeat(repeat, t, repeatLabels)}
                    </span>
                  ) : (
                    <span className="text-muted-foreground group-hover/field:underline">{t('sweep.shared.setRepeat')}</span>
                  )}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-64 p-0" align="start" onOpenAutoFocus={focusPickerList}>
                <Command className="h-auto outline-hidden">
                  <CommandList className="max-h-none overflow-visible">
                    <PickerScrollArea>
                      <CommandGroup>
                        {repeatOrder.map((key) => (
                          <CommandItem
                            key={key}
                            value={key}
                            onSelect={() => {
                              applyRepeat({ frequency: key });
                              setRepeatPopoverOpen(false);
                            }}
                          >
                            {repeatLabels[key]}
                            <PickerCheck selected={repeat?.frequency === key} />
                          </CommandItem>
                        ))}
                      </CommandGroup>
                      <CommandSeparator />
                      <CommandGroup>
                        <CommandItem
                          value="custom"
                          onSelect={() => applyRepeat({
                            frequency: 'custom',
                            interval: repeat?.frequency === 'custom' ? (repeat.interval ?? 1) : 1,
                            unit: repeat?.frequency === 'custom' ? (repeat.unit ?? 'days') : 'days',
                          })}
                        >
                          {t('sweep.shared.custom')}
                          <PickerCheck selected={repeat?.frequency === 'custom'} />
                        </CommandItem>
                      </CommandGroup>
                    </PickerScrollArea>
                    {repeat && (
                      <PickerFooter>
                        <ClearPickerItem
                          label={t('sweep.shared.clear')}
                          onSelect={() => {
                            applyRepeat(null);
                            setRepeatPopoverOpen(false);
                          }}
                        />
                      </PickerFooter>
                    )}
                  </CommandList>
                </Command>
                {/* Outside the Command list: its key handling would otherwise
                    swallow typing and Enter in these inputs. */}
                {repeat?.frequency === 'custom' && (
                  <div className="flex items-center gap-2 border-t p-3">
                    <span className="text-sm text-muted-foreground">{t('sweep.shared.every')}</span>
                    <Input
                      type="number"
                      min={1}
                      value={repeat.interval ?? 1}
                      onChange={(e) => {
                        const interval = Math.max(1, Number.parseInt(e.target.value, 10) || 1);
                        // Typing sends one update once the user pauses, not one per keystroke.
                        applyRepeat({ frequency: 'custom', interval, unit: repeat?.unit ?? 'days' }, true);
                      }}
                      className="w-16 text-center"
                    />
                    <Select
                      value={repeat.unit ?? 'days'}
                      onValueChange={(value) => {
                        applyRepeat({
                          frequency: 'custom',
                          interval: repeat?.interval ?? 1,
                          unit: value as NonNullable<Task['repeat']>['unit'],
                        });
                      }}
                    >
                      <SelectTrigger className="w-28">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="days">{t('sweep.shared.repeatUnit.days')}</SelectItem>
                        <SelectItem value="weeks">{t('sweep.shared.repeatUnit.weeks')}</SelectItem>
                        <SelectItem value="months">{t('sweep.shared.repeatUnit.months')}</SelectItem>
                        <SelectItem value="years">{t('sweep.shared.repeatUnit.years')}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </PopoverContent>
            </Popover>
          </div>
          )}

          {/* Created */}
          {isFieldVisible('created') && (
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 w-32 flex-shrink-0">
              <Clock className="h-4 w-4 text-muted-foreground" />
              <span className="text-sm text-muted-foreground">{t('sweep.shared.created')}</span>
            </div>
            <div className="flex-1 h-8 text-sm rounded-md px-2 -mx-2 flex items-center">
              <span className="tabular-nums">
                {format(task.createdAt, 'MMM d, yyyy')}
              </span>
            </div>
          </div>
          )}

          {/* GitHub issue badge */}
          {task.githubIssueNumber != null && task.githubRepoLinkId != null && (
            <GithubIssueBadge task={task} />
          )}

          {/* The WeldDesk ticket the task was created from */}
          {task.sourceType && task.sourceId && (
            <TaskSourceTicket sourceType={task.sourceType} sourceId={task.sourceId} />
          )}

          {/* The WeldHR checklist the task belongs to */}
          {task.hrSource && <TaskSourceHr source={task.hrSource} />}

          {onSaveCustomFields && (
            <CustomFieldsSidebarSection
              key={task.id}
              entityType="task"
              values={(task as { customFields?: Record<string, unknown> }).customFields}
              onSave={onSaveCustomFields}
              layout="row"
            />
          )}

          </div>

          {agileSections}

          {/* Subtasks — includes the parent-task row at the top when the
              selected task is a subtask. `currentTaskId` keeps the active
              row visually highlighted so the user knows which task is open. */}
          {isFieldVisible('subtasks') && onCreateSubtask && (
            <div className="mt-6">
              <SubtasksSection
                subtasks={subtasks}
                parentTask={parentTask}
                ancestorTasks={ancestorTasks}
                currentTaskId={task.id}
                rootTask={{ id: task.id, title: task.title, status: task.status }}
                onCreateSubtask={onCreateSubtask}
                onToggleSubtask={onToggleSubtask}
                onNavigateToTask={onNavigateToTask}
              />
            </div>
          )}

          {/* Dependencies */}
          {isFieldVisible('dependencies') && onAddDependency && (
            <div className="mt-6">
              <DependenciesSection
                taskId={task.id}
                dependencyTasks={dependencyTasks}
                blockingTasks={blockingTasks}
                allProjectTasks={allProjectTasks}
                onAddDependency={onAddDependency}
                onRemoveDependency={onRemoveDependency}
                onNavigateToTask={onNavigateToTask}
              />
            </div>
          )}

          {/* Attachments — shown when the field is switched on, and always
              when the task actually has attachments (so they are never hidden
              behind a field setting). */}
          {(isFieldVisible('attachments') || attachments.length > 0) && (onAttachmentAdd || onAttachmentsChange) && (
            <div className="mt-6 group/attachments-section">
              <div className={cn("flex items-center justify-between", !attachmentsCollapsed && "mb-2")}>
                <Button variant="ghost" onClick={() => setAttachmentsCollapsed(!attachmentsCollapsed)} className="flex h-8 items-center gap-2 px-0 has-[>svg]:px-0 hover:bg-transparent dark:hover:bg-transparent">
                  <ChevronRight className={cn("h-3.5 w-3.5 text-muted-foreground transition-transform duration-200", !attachmentsCollapsed && "rotate-90")} />
                  <span className="text-sm font-medium text-foreground">{t('sweep.shared.attachments')}</span>
                  {attachments.length > 0 && (
                    <span className="text-[10px] font-mono text-gray-600 dark:text-muted-foreground bg-gray-100 dark:bg-secondary border border-gray-200 dark:border-border min-w-[17px] h-[17px] px-1 flex items-center justify-center rounded-[5px]">
                      {/* Digits have no descender, so centring the text line
                          leaves them ~1px high in the box; nudge them down. */}
                      <span className="relative top-px">{attachments.length}</span>
                    </span>
                  )}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-6 w-6 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors opacity-0 group-hover/attachments-section:opacity-100"
                >
                  <Plus className="h-3.5 w-3.5" />
                </Button>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                multiple
                onChange={(e) => {
                  void handleFiles(e.target.files);
                  if (fileInputRef.current) fileInputRef.current.value = '';
                }}
                className="hidden"
                accept="*/*"
              />

              {!attachmentsCollapsed && (<>
              {/* Upload Progress */}
              {isUploading && currentFileName && (
                <div className="flex items-center gap-2 px-2 py-1.5 mb-2 text-xs text-muted-foreground">
                  <div className="flex-1 min-w-0">
                    <span className="truncate block">{currentFileName}</span>
                  </div>
                  <div className="w-20 h-1.5 bg-muted rounded-full overflow-hidden flex-shrink-0">
                    <div
                      className="h-full bg-primary transition-all"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                  <span className="flex-shrink-0">{progress}%</span>
                </div>
              )}

              {/* Preview Dialog */}
              {previewAttachment && (() => {
                const type = isPreviewable(previewAttachment.fileName);
                return (
                  <div className="fixed inset-0 z-50 flex items-center justify-center">
                    <div className="absolute inset-0 bg-black/60" aria-hidden="true" onClick={() => setPreviewAttachment(null)} />
                    <div className="fixed top-4 right-4 z-20 flex items-center gap-2">
                      <a
                        href={previewAttachment.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-2 bg-black/50 hover:bg-black/70 rounded-lg text-white"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Download className="h-4.5 w-4.5" />
                      </a>
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => setPreviewAttachment(null)}
                        className="p-2 bg-black/50 hover:bg-black/70 rounded-lg text-white"
                      >
                        <X className="h-4.5 w-4.5" />
                      </Button>
                    </div>
                    <div className="relative z-10 max-w-[90vw] max-h-[90vh] flex flex-col">
                      <div className="flex items-center justify-center overflow-auto">
                        {type === 'image' && (
                          <img src={previewAttachment.url} alt={previewAttachment.fileName} className="max-w-[85vw] max-h-[80vh] object-contain" />
                        )}
                        {type === 'video' && (
                          <video src={previewAttachment.url} controls className="max-w-[85vw] max-h-[80vh]" />
                        )}
                        {type === 'pdf' && (
                          <iframe src={previewAttachment.url} title={previewAttachment.fileName} className="w-[85vw] h-[80vh] border-0" />
                        )}
                        {!type && (
                          <div className="py-12 px-8 text-center text-sm text-muted-foreground">
                            {t('sweep.shared.previewNotAvailable')}
                            <br />
                            <a href={previewAttachment.url} target="_blank" rel="noopener noreferrer" className="text-primary underline mt-2 inline-block">
                              {t('sweep.shared.openFile')}
                            </a>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {attachments.length === 0 && !isUploading && (
                <p className="text-sm text-muted-foreground mt-0.5">{t('sweep.shared.noAttachmentsYet')}</p>
              )}

              {attachments.length > 0 && (
                <div className="space-y-1">
                  {attachments.map((attachment) => {
                    const Icon = getFileIcon(attachment.fileName);
                    return (
                      <div
                        key={attachment.id}
                        className="relative flex items-center gap-2 py-1.5 rounded-md group cursor-pointer"
                      >
                        <button
                          type="button"
                          aria-label={attachment.fileName}
                          onClick={() => setPreviewAttachment(attachment)}
                          className="absolute inset-0 rounded-md cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        />
                        <div className="h-8 w-8 rounded-md bg-muted flex items-center justify-center flex-shrink-0">
                          <Icon className="h-4 w-4 text-muted-foreground" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm truncate text-foreground group-hover:underline">{attachment.fileName}</p>
                          <p className="text-xs text-muted-foreground">
                            {formatFileSize(attachment.fileSize)}
                          </p>
                        </div>
                        <div className="relative z-[1] flex items-center gap-1 flex-shrink-0">
                          <a
                            href={attachment.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex h-6 w-6 items-center justify-center hover:bg-muted rounded-md opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground hover:text-foreground"
                            title={t('sweep.shared.download')}
                          >
                            <Download className="h-3.5 w-3.5" />
                          </a>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={(e) => { e.stopPropagation(); handleRemoveAttachment(attachment.id); }}
                            className="h-6 w-6 rounded-md opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground hover:text-red-500 hover:bg-red-100 dark:hover:bg-red-900/30"
                            title={t('sweep.shared.remove')}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              </>)}
            </div>
          )}

        </div>
      )}

      {/* History Tab */}
      {activeTab === 'history' && taskId && (
        <div className="-mx-4">
          {/* flow-api `/tasks` audits every task as `project_task`, with or
              without a project (CRM and personal tasks included). */}
          <EntityAuditPanel entityType="project_task" entityId={taskId} formatValue={formatHistoryValue} />
        </div>
      )}

      </div>
    </div>
  );
}

/** Index of the next sibling at the same depth (skipping descendants) for row `i`, or -1. */
function findNextSiblingIndex(subtasks: SubtaskItem[], i: number): number {
  const d = subtasks[i].depth ?? 0;
  for (let j = i + 1; j < subtasks.length; j++) {
    const dj = subtasks[j].depth ?? 0;
    if (dj === d) return j;
    if (dj < d) return -1;
  }
  return -1;
}

// Ancestor lookup: in DFS order, row i's ancestor at depth c is
// simply the most recent preceding row whose depth equals c —
// any rows between them are strictly deeper (descendants of that
// ancestor's subtree that contain row i). A later sibling of the
// ancestor would only appear AFTER the ancestor's entire subtree
// closes, i.e. after row i.
function findAncestorContinuations(
  subtasks: SubtaskItem[],
  nextSiblingAt: number[],
  i: number,
): AncestorContinuation[] {
  const d = subtasks[i].depth ?? 0;
  const arr: AncestorContinuation[] = [];
  for (let c = 0; c < d; c++) {
    let j = i - 1;
    while (j >= 0 && (subtasks[j].depth ?? 0) !== c) j--;
    const target = j >= 0 ? nextSiblingAt[j] : -1;
    arr.push({ depth: c, show: target !== -1, target });
  }
  return arr;
}

/** Whether the guide column at `depth` draws a line through a row. */
type AncestorContinuation = {
  depth: number;
  show: boolean;
  /** Index of the later sibling this line runs down to (-1 when none). */
  target: number;
};

// Subtask tree geometry. Level 0 is the root row; each level indents by
// TREE_INDENT. A row's guide drops from TREE_TRUNK_GAP below its parent's
// checkbox, down the checkbox's centre, and turns into the row with a rounded
// elbow that stops TREE_ELBOW_GAP short of the row's own checkbox.
const TREE_CHECKBOX = 14;
const TREE_INDENT = 20;
const TREE_LEFT = 4;
const TREE_ELBOW_RADIUS = 6;
const TREE_ELBOW_GAP = 3;
const TREE_LINE = 'var(--color-border)';
/** A guide leading into the open or hovered row. */
const TREE_LINE_DARK = 'color-mix(in srgb, var(--color-border), var(--color-foreground) 20%)';
/** Space between a checkbox and the trunk that drops from it to its children. */
const TREE_TRUNK_GAP = 3;
const treeCheckboxLeft = (level: number) => TREE_LEFT + level * TREE_INDENT;
/** x of the guide for rows at `level`: the centre of the level-above checkbox. */
const treeGuideX = (level: number) => treeCheckboxLeft(level - 1) + Math.floor(TREE_CHECKBOX / 2);

/** Per-row guide-line data for the subtask tree (see the render comment for what each array means). */
function computeSubtaskTreeGuides(subtasks: SubtaskItem[]): {
  nextSiblingAt: number[];
  ancestorContinuations: AncestorContinuation[][];
  hasChildBelow: boolean[];
} {
  const nextSiblingAt = subtasks.map((_, i) => findNextSiblingIndex(subtasks, i));
  const ancestorContinuations = subtasks.map((_, i) => findAncestorContinuations(subtasks, nextSiblingAt, i));
  // A row "has a direct child below" when the next row in the flat
  // list sits one level deeper (DFS always emits a parent's first
  // child immediately after the parent). That means we need a
  // descending trunk at col d+1 from this row's middle down to its
  // bottom, so the child's upper vertical at col d+1 visually
  // threads back to THIS row — not to some distant ancestor.
  const hasChildBelow: boolean[] = subtasks.map((s, i) => {
    const d = s.depth ?? 0;
    const next = subtasks[i + 1];
    return !!next && (next.depth ?? 0) === d + 1;
  });
  return { nextSiblingAt, ancestorContinuations, hasChildBelow };
}

export function SubtasksSection({
  subtasks,
  parentTask,
  ancestorTasks,
  currentTaskId,
  rootTask,
  onCreateSubtask,
  onToggleSubtask,
  onNavigateToTask,
}: Readonly<{
  subtasks: SubtaskItem[];
  parentTask?: { id: string; title: string; status?: string } | null;
  /** The open task's ancestors, root first (last = direct parent). Wins over `parentTask`. */
  ancestorTasks?: { id: string; title: string; status?: string }[];
  /** The task currently shown in the panel — if it matches a subtask row,
   *  that row stays highlighted so the user can see which item they're on. */
  currentTaskId?: string;
  /** The task whose children populate `subtasks` — rendered as the root of
   *  the tree above the list so the first-level children visually thread
   *  back to their ACTUAL parent instead of to the `parentTask` breadcrumb
   *  (which is the grandparent of those children). */
  rootTask?: { id: string; title: string; status?: string };
  onCreateSubtask: (title: string) => void;
  onToggleSubtask?: (subtaskId: string, currentStatus: string) => void;
  onNavigateToTask?: (taskId: string) => void;
}>) {
  const t = useTranslations();
  const subtaskDraftKey = `subtask:${currentTaskId ?? ''}`;
  const [collapsed, setCollapsed] = useState(false);
  const [isAdding, setIsAdding] = useState(() => subtaskDrafts.read(subtaskDraftKey) !== null);
  // The panel stays mounted while it moves between tasks: the field belongs to the task it was opened for.
  const [addingFor, setAddingFor] = useState(subtaskDraftKey);
  if (addingFor !== subtaskDraftKey) {
    setAddingFor(subtaskDraftKey);
    setIsAdding(subtaskDrafts.read(subtaskDraftKey) !== null);
  }
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  // `subtasks` can carry the whole subtree (rows below depth 0); the count
  // covers the open task's direct children only.
  const directSubtasks = subtasks.filter(s => (s.depth ?? 0) === 0);
  const completedCount = directSubtasks.filter(s => s.status === 'done').length;
  const totalCount = directSubtasks.length;
  // Previous / next in the task panel step through these subtasks, in the order shown.
  useObjectPanelNavigationSource({ type: 'task', ids: subtasks.map((s) => s.id) });

  // When the selected task is a subtask, the chain it hangs from is shown
  // above it: the top-most ancestor is the tree root, every further ancestor
  // and then the selected task follow one level deeper each, and the
  // selected task's own subtasks sit below it. Effect: "main task → subtask →
  // selected → selected's children". Top-level tasks (no parent) show only
  // their children: repeating the open task as the first row made it read
  // like the task was its own subtask.
  let ancestors: { id: string; title: string; status?: string }[] = [];
  if (ancestorTasks && ancestorTasks.length > 0) ancestors = ancestorTasks;
  else if (parentTask) ancestors = [parentTask];
  const effectiveRoot = ancestors[0];

  // "Add subtask" only reveals an inline title field; the subtask is created
  // when the user submits a title (see InlineSubtaskInput).
  const startAdding = () => {
    setCollapsed(false);
    setIsAdding(true);
  };
  const effectiveSubtasks: SubtaskItem[] = effectiveRoot && rootTask
    ? [
        ...ancestors.slice(1).map((a, i) => ({ id: a.id, title: a.title, status: a.status || 'todo', assignee: null, depth: i })),
        { id: rootTask.id, title: rootTask.title, status: rootTask.status || 'todo', assignee: null, depth: ancestors.length - 1 },
        ...subtasks.map((s) => ({ ...s, depth: (s.depth ?? 0) + ancestors.length })),
      ]
    : subtasks;
  // A guide darkens along its whole length when the row it leads into is
  // the open task or hovered — trunk, pass-through and elbow alike.
  const leadsToHighlighted = (idx: number): boolean =>
    idx >= 0 && idx < effectiveSubtasks.length
    && (effectiveSubtasks[idx].id === currentTaskId || hoveredIndex === idx);

  return (
    <div style={{ overflow: 'hidden', maxWidth: '100%' }} className="group/subtasks-section">
      <div className={cn("flex items-center justify-between", !collapsed && "mb-2")}>
        <Button variant="ghost" onClick={() => setCollapsed(!collapsed)} className="flex h-8 items-center gap-2 px-0 has-[>svg]:px-0 hover:bg-transparent dark:hover:bg-transparent">
          <ChevronRight className={cn("h-3.5 w-3.5 text-muted-foreground transition-transform duration-200", !collapsed && "rotate-90")} />
          <span className="text-sm font-medium text-foreground">{t('sweep.shared.subtasks')}</span>
          {totalCount > 0 && (
            <span className="text-[10px] font-mono text-gray-600 dark:text-muted-foreground bg-gray-100 dark:bg-secondary border border-gray-200 dark:border-border min-w-[18px] h-[18px] px-1 flex items-center justify-center rounded-[5px]">
              {completedCount}/{totalCount}
            </span>
          )}
        </Button>
        {subtasks.length > 0 && (
          <Button
            variant="ghost"
            size="icon"
            onClick={startAdding}
            className="inline-flex items-center justify-center h-6 w-6 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors opacity-0 group-hover/subtasks-section:opacity-100"
          >
            <Plus className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>

      {!collapsed && (<>
      {/* Root row — the task whose children fill the list. Shown only when
          there ARE subtasks, so deep-level children's col-0 elbows visually
          thread back to THIS row (their real parent) instead of to the
          `parentTask` breadcrumb above it (which is the grandparent). It is
          level 0 of the tree geometry (treeCheckboxLeft / treeGuideX), and
          carries only a trunk down from its checkbox — no elbow, since
          nothing sits above the root. */}
      {effectiveRoot && effectiveSubtasks.length > 0 && (
        <div
          style={{ display: 'flex', alignItems: 'center', gap: 8, padding: `5px 4px 5px ${treeCheckboxLeft(0)}px`, position: 'relative' }}
          className={cn('group/root-task rounded-md', effectiveRoot.id !== currentTaskId && 'cursor-pointer')}
        >
          {/* Trunk from the root checkbox down into the first row's guide */}
          <div
            style={{ position: 'absolute', left: treeGuideX(1), top: `calc(50% + ${TREE_CHECKBOX / 2 + TREE_TRUNK_GAP}px)`, bottom: 0, width: 1, backgroundColor: leadsToHighlighted(0) ? TREE_LINE_DARK : TREE_LINE, pointerEvents: 'none' }}
          />
          {effectiveRoot.id !== currentTaskId && (
            <button
              type="button"
              aria-label={effectiveRoot.title}
              onClick={() => onNavigateToTask?.(effectiveRoot.id)}
              className="absolute inset-0 rounded-md cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            />
          )}
          <div className="relative z-[1]">
            <Checkbox
              checked={effectiveRoot.status === 'done'}
              onClick={(e) => e.stopPropagation()}
              onCheckedChange={() => onToggleSubtask?.(effectiveRoot.id, effectiveRoot.status || 'todo')}
              style={{ width: 14, height: 14, flexShrink: 0 }}
              className="group-hover/root-task:border-muted-foreground/70"
            />
          </div>
          <span
            style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left', fontSize: 14, fontWeight: 500 }}
            className={cn(
              effectiveRoot.status === 'done' ? 'line-through text-muted-foreground' : 'text-foreground',
            )}
          >
            {effectiveRoot.title}
          </span>
          {effectiveRoot.id !== currentTaskId && (
            <Button
              variant="ghost"
              size="icon"
              onClick={(e) => { e.stopPropagation(); onNavigateToTask?.(effectiveRoot.id); }}
              style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)' }}
              className="z-[1] size-5 rounded-[6px] text-muted-foreground opacity-0 group-hover/root-task:opacity-100 transition-opacity hover:text-foreground"
            >
              <ChevronRight style={{ width: 14, height: 14 }} />
            </Button>
          )}
        </div>
      )}

      {/* Subtask list - tree view. Flat list is actually a DFS traversal of
          the full subtree; each row carries `depth` so we draw the nesting
          explicitly with connector columns (not just padding) so the tree
          READS as hierarchical — each subtask visually threads back to its
          parent subtask through a continuous vertical guide line.
          Per row we need:
          - `nextSiblingAt[i]`: index of the next sibling at the same depth
            within the same parent (skip descendants). -1 if it's the last
            sibling in its group. Controls whether row i's OWN column draws
            the lower half of the vertical line (the bit heading down to
            the next sibling's elbow).
          - `ancestorContinuations[i][c].show`: whether the column at depth c
            should draw a full-height vertical line through row i. True iff
            row i's ancestor at depth c is NOT the last sibling in its own
            group — meaning the tree at depth c still has unfinished
            business below, and the guide line must continue past row i. */}
      {effectiveSubtasks.length > 0 && (() => {
            const { nextSiblingAt, ancestorContinuations, hasChildBelow } = computeSubtaskTreeGuides(effectiveSubtasks);
            return (
            <div style={{ overflow: 'hidden', maxWidth: '100%' }}>
              {effectiveSubtasks.map((subtask, index) => {
                const depth = subtask.depth ?? 0;
                const nextSiblingIndex = nextSiblingAt[index];
                const isLast = nextSiblingIndex === -1;
                const isActive = subtask.id === currentTaskId;
                const nextIsActive = nextSiblingIndex !== -1 && effectiveSubtasks[nextSiblingIndex].id === currentTaskId;
                const isHovered = hoveredIndex === index;
                const nextIsHovered = nextSiblingIndex !== -1 && hoveredIndex === nextSiblingIndex;
                const continuations = ancestorContinuations[index];
                const descendToChild = hasChildBelow[index];
                // Upper vertical + curve lead INTO this row's checkbox, so
                // they darken when this row is active OR hovered. The lower
                // vertical on this row leads DOWN to the NEXT row's checkbox,
                // so it darkens when the next row is active OR hovered.
                const upperDark = isActive || isHovered;
                const lowerDark = nextIsActive || nextIsHovered;
                const DARK = TREE_LINE_DARK;
                const DEFAULT = TREE_LINE;
                // Rows sit one level below the root row (level 0), also when
                // there's no root row, so first-level rows keep their guide.
                const level = depth + 1;
                const checkboxLeft = treeCheckboxLeft(level);
                const guideX = treeGuideX(level);
                return (
                  <div
                    key={subtask.id}
                    onMouseEnter={() => setHoveredIndex(index)}
                    onMouseLeave={() => setHoveredIndex(null)}
                    className="flex overflow-hidden max-w-full relative"
                  >
                    {/* Tree guides, all measured from the checkbox they
                        hang from: a row at level L (root row = level 0) has
                        its checkbox at x = treeCheckboxLeft(L), and its guide
                        runs down the centre of its parent's checkbox. Lines
                        are absolutely positioned behind the row content. */}
                    {continuations.map(({ depth: ancestorDepth, show, target }) => show && (
                      <div
                        key={ancestorDepth}
                        style={{ position: 'absolute', left: treeGuideX(ancestorDepth + 1), top: 0, bottom: 0, width: 1, backgroundColor: leadsToHighlighted(target) ? DARK : DEFAULT, pointerEvents: 'none' }}
                      />
                    ))}
                    {/* Upper guide into the elbow — the very first row has
                        nothing above it when there's no root row. */}
                    {(index > 0 || !!effectiveRoot) && (
                      <div
                        style={{ position: 'absolute', left: guideX, top: 0, height: `calc(50% - ${TREE_ELBOW_RADIUS}px)`, width: 1, backgroundColor: upperDark ? DARK : DEFAULT, pointerEvents: 'none' }}
                      />
                    )}
                    {/* Rounded elbow, ending just short of this row's checkbox */}
                    <div
                      style={{
                        position: 'absolute',
                        left: guideX,
                        top: `calc(50% - ${TREE_ELBOW_RADIUS}px)`,
                        width: checkboxLeft - TREE_ELBOW_GAP - guideX,
                        height: TREE_ELBOW_RADIUS + 0.5,
                        boxSizing: 'border-box',
                        borderLeft: `1px solid ${upperDark ? DARK : DEFAULT}`,
                        borderBottom: `1px solid ${upperDark ? DARK : DEFAULT}`,
                        borderBottomLeftRadius: TREE_ELBOW_RADIUS,
                        pointerEvents: 'none',
                      }}
                    />
                    {/* Guide on down to the next sibling — darkens when that
                        sibling is active OR hovered, so it leads into its elbow. */}
                    {!isLast && (
                      <div
                        style={{ position: 'absolute', left: guideX, top: '50%', bottom: 0, width: 1, backgroundColor: lowerDark ? DARK : DEFAULT, pointerEvents: 'none' }}
                      />
                    )}
                    {/* Trunk from this row's checkbox down to its first child;
                        darkens with that child, like the child's own elbow. */}
                    {descendToChild && (
                      <div
                        style={{ position: 'absolute', left: treeGuideX(level + 1), top: `calc(50% + ${TREE_CHECKBOX / 2 + TREE_TRUNK_GAP}px)`, bottom: 0, width: 1, backgroundColor: leadsToHighlighted(index + 1) ? DARK : DEFAULT, pointerEvents: 'none' }}
                      />
                    )}
                    {/* Subtask row — no hover bg, darkening comes from the
                        connector lines and checkbox border instead. */}
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => onNavigateToTask?.(subtask.id)}
                      onKeyDown={activateOnKey(() => onNavigateToTask?.(subtask.id))}
                      style={{ display: 'flex', alignItems: 'center', gap: 8, padding: `5px 4px 5px ${checkboxLeft}px`, overflow: 'hidden', flex: 1, minWidth: 0, cursor: 'pointer' }}
                      className="group/subtask rounded-md relative"
                    >
                      <div>
                        {/* The open row's checkbox looks exactly like a hovered one. */}
                        <Checkbox
                          checked={subtask.status === 'done'}
                          onClick={(e) => e.stopPropagation()}
                          onCheckedChange={() => onToggleSubtask?.(subtask.id, subtask.status)}
                          style={{ width: 14, height: 14, flexShrink: 0 }}
                          className={cn((isActive || isHovered) && 'border-muted-foreground/70')}
                        />
                      </div>
                      <span
                        style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left', fontSize: 14 }}
                        className={cn(
                          subtask.status === 'done' ? "line-through text-muted-foreground" : "text-foreground"
                        )}
                      >
                        {subtask.title}
                      </span>
                      {subtask.id !== currentTaskId && (
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => onNavigateToTask?.(subtask.id)}
                          style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)' }}
                          className="size-5 rounded-[6px] text-muted-foreground opacity-0 group-hover/subtask:opacity-100 transition-opacity hover:text-foreground"
                        >
                          <ChevronRight style={{ width: 14, height: 14 }} />
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            );
          })()}

      {isAdding && (
        <div className="py-1">
          <InlineSubtaskInput
            key={subtaskDraftKey}
            draftKey={subtaskDraftKey}
            placeholder={t('sweep.shared.subtaskTitlePlaceholder')}
            // The field stays open (and focused) after each Enter so several
            // subtasks can be typed in a row; Escape or blurring it empty closes it.
            onSubmit={onCreateSubtask}
            onCancel={() => setIsAdding(false)}
          />
        </div>
      )}

      {subtasks.length === 0 && !isAdding && (
        <Button
          variant="ghost"
          type="button"
          onClick={startAdding}
          className="inline-flex items-center gap-1.5 py-1 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <Plus className="h-3.5 w-3.5" />
          {t('sweep.shared.addSubtask')}
        </Button>
      )}
      </>)}
    </div>
  );
}

function DependenciesSection({
  taskId,
  dependencyTasks,
  blockingTasks,
  allProjectTasks,
  onAddDependency,
  onRemoveDependency,
  onNavigateToTask,
}: Readonly<{
  taskId: string;
  dependencyTasks: DependencyTask[];
  blockingTasks: DependencyTask[];
  allProjectTasks: DependencyTask[];
  onAddDependency?: (targetTaskId: string, type: 'blocks' | 'blockedBy') => void;
  onRemoveDependency?: (targetTaskId: string, type: 'blocks' | 'blockedBy') => void;
  onNavigateToTask?: (taskId: string) => void;
}>) {
  const st = useTranslations();
  const [collapsed, setCollapsed] = useState(dependencyTasks.length === 0 && blockingTasks.length === 0);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [depType, setDepType] = useState<'blockedBy' | 'blocks'>('blockedBy');
  const [search, setSearch] = useState('');

  const totalDeps = dependencyTasks.length + blockingTasks.length;
  const hasDeps = totalDeps > 0;

  // Exclude self and already-linked tasks
  const linkedIds = new Set([
    taskId,
    ...dependencyTasks.map(t => t.id),
    ...blockingTasks.map(t => t.id),
  ]);
  const availableTasks = allProjectTasks.filter(t => !linkedIds.has(t.id));

  const statusSquare = (status: string) => {
    const colors: Record<string, string> = {
      todo: 'bg-gray-400',
      in_progress: 'bg-blue-500',
      review: 'bg-yellow-500',
      testing: 'bg-purple-500',
      done: 'bg-green-500',
      cancelled: 'bg-gray-300',
    };
    return <span className={cn("inline-block w-2.5 h-2.5 rounded-[3px] flex-shrink-0", colors[status] || 'bg-gray-400')} />;
  };

  const renderDepRow = (dep: DependencyTask, type: 'blockedBy' | 'blocks', index: number, isLast: boolean) => (
    <div key={dep.id} style={{ display: 'flex', overflow: 'hidden', maxWidth: '100%' }}>
      {/* Tree connector */}
      <div style={{ width: 18, flexShrink: 0, position: 'relative' }}>
        <div style={{ position: 'absolute', left: 6, top: 0, height: 'calc(50% - 5px)', width: 1, backgroundColor: 'var(--color-border)' }} />
        <div style={{ position: 'absolute', left: 6, top: 'calc(50% - 6px)', width: 8, height: 8, borderLeft: '1px solid var(--color-border)', borderBottom: '1px solid var(--color-border)', borderRadius: '0 0 0 6px' }} />
        {!isLast && (
          <div style={{ position: 'absolute', left: 6, top: 'calc(50% + 2px)', bottom: 0, width: 1, backgroundColor: 'var(--color-border)' }} />
        )}
      </div>
      {/* Row */}
      <div
        style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 4px', overflow: 'hidden', flex: 1, minWidth: 0 }}
        className="rounded-md hover:bg-muted/50 group/dep-item relative"
      >
        {statusSquare(dep.status)}
        <Button
          variant="ghost"
          onClick={() => onNavigateToTask?.(dep.id)}
          style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left', fontSize: 14 }}
          className="text-foreground hover:text-primary transition-colors"
        >
          {dep.title}
        </Button>
        {dep.key && (
          <span className="text-[10px] font-mono text-muted-foreground bg-muted px-1.5 py-0.5 rounded flex-shrink-0">{dep.key}</span>
        )}
        {onRemoveDependency && (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => onRemoveDependency(dep.id, type)}
            style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)' }}
            className="p-0.5 rounded-md hover:bg-muted text-muted-foreground opacity-0 group-hover/dep-item:opacity-100 transition-all"
          >
            <X className="h-3 w-3" />
          </Button>
        )}
      </div>
    </div>
  );

  return (
    <div className="group/deps-section">
      <div className={cn("flex items-center justify-between", !collapsed && "mb-2")}>
        <Button variant="ghost" onClick={() => setCollapsed(!collapsed)} className="flex h-8 items-center gap-2 px-0 has-[>svg]:px-0 hover:bg-transparent dark:hover:bg-transparent">
          <ChevronRight className={cn("h-3.5 w-3.5 text-muted-foreground transition-transform duration-200", !collapsed && "rotate-90")} />
          <span className="text-sm font-medium text-foreground">{st('sweep.shared.dependencies')}</span>
          {totalDeps > 0 && (
            <span className="text-[10px] font-mono text-gray-600 dark:text-muted-foreground bg-gray-100 dark:bg-secondary border border-gray-200 dark:border-border min-w-[18px] h-[18px] px-1 flex items-center justify-center rounded-[5px]">
              {totalDeps}
            </span>
          )}
        </Button>
        {onAddDependency && (
          <Popover open={popoverOpen} onOpenChange={(open) => { setPopoverOpen(open); if (!open) setSearch(''); }}>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="icon" className="h-6 w-6 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors opacity-0 group-hover/deps-section:opacity-100">
                <Plus className="h-3.5 w-3.5" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-[280px] p-0" align="end" side="bottom" sideOffset={4}>
              <div className="flex items-center border-b border-border">
                <Button
                  variant="ghost"
                  onClick={() => setDepType('blockedBy')}
                  className={cn(
                    "flex-1 text-xs font-medium py-2.5 text-center transition-colors border-b-2",
                    depType === 'blockedBy'
                      ? "text-foreground border-primary"
                      : "text-muted-foreground border-transparent hover:text-foreground"
                  )}
                >
                  {st('sweep.shared.blockedBy')}
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => setDepType('blocks')}
                  className={cn(
                    "flex-1 text-xs font-medium py-2.5 text-center transition-colors border-b-2",
                    depType === 'blocks'
                      ? "text-foreground border-primary"
                      : "text-muted-foreground border-transparent hover:text-foreground"
                  )}
                >
                  {st('sweep.shared.blocking')}
                </Button>
              </div>
              <Command>
                <CommandInput
                  placeholder={st('sweep.shared.searchTasksPlaceholder')}
                  value={search}
                  onValueChange={setSearch}
                />
                <CommandList>
                  <CommandEmpty>{st('sweep.shared.noTasksFound')}</CommandEmpty>
                  <CommandGroup>
                    {availableTasks.map((t) => (
                      <CommandItem
                        key={t.id}
                        value={`${t.title} ${t.key || ''}`}
                        onSelect={() => {
                          onAddDependency?.(t.id, depType);
                          setPopoverOpen(false);
                          setSearch('');
                        }}
                      >
                        {statusSquare(t.status)}
                        <span className="truncate">{t.title}</span>
                        {t.key && <CommandShortcut>{t.key}</CommandShortcut>}
                      </CommandItem>
                    ))}
                  </CommandGroup>
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
        )}
      </div>

      {!collapsed && (<>
      {/* Blocked by */}
      {dependencyTasks.length > 0 && (
        <div className="mb-2">
          <span className="text-[11px] font-medium text-muted-foreground mb-1 block">{st('sweep.shared.blockedBy')}</span>
          <div>
            {dependencyTasks.map((dep, i) => renderDepRow(dep, 'blockedBy', i, i === dependencyTasks.length - 1))}
          </div>
        </div>
      )}

      {/* Blocking */}
      {blockingTasks.length > 0 && (
        <div className="mb-2">
          <span className="text-[11px] font-medium text-muted-foreground mb-1 block">{st('sweep.shared.blocking')}</span>
          <div>
            {blockingTasks.map((dep, i) => renderDepRow(dep, 'blocks', i, i === blockingTasks.length - 1))}
          </div>
        </div>
      )}

      {!hasDeps && (
        <p className="text-sm text-muted-foreground">{st('sweep.shared.noDependenciesYet')}</p>
      )}
      </>)}
    </div>
  );
}

function CommentContent({ content, membersMap }: Readonly<{ content: string; membersMap: Map<string, string> }>) {
  const mentionRegex = /<@([^>]+)>/g;
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = mentionRegex.exec(content)) !== null) {
    if (match.index > lastIndex) {
      parts.push(content.substring(lastIndex, match.index));
    }
    const userId = match[1];
    const name = membersMap.get(userId) ?? userId;
    parts.push(
      <span key={key++} className="comment-mention-badge">@{name}</span>
    );
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < content.length) {
    parts.push(content.substring(lastIndex));
  }

  return <>{parts}</>;
}

export function CommentsList({
  comments,
  currentUserId,
  onAddComment,
  onUpdateComment,
  onDeleteComment,
}: Readonly<{
  comments: TaskComment[];
  currentUserId?: string;
  onAddComment: (content: string) => void;
  onUpdateComment?: (commentId: string, content: string) => void;
  onDeleteComment?: (commentId: string) => void;
}>) {
  const t = useTranslations();
  const [newComment, setNewComment] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const membersMapRef = useRef(new Map<string, string>());
  const { data: membersData } = useWorkspaceMembers();

  useEffect(() => {
    const map = new Map<string, string>();
    for (const m of membersData?.data ?? []) {
      if (m.userId && m.name) map.set(m.userId, m.name);
    }
    membersMapRef.current = map;
  }, [membersData]);
  const commentsListRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to bottom when comments change
  useEffect(() => {
    if (commentsListRef.current) {
      commentsListRef.current.scrollTop = commentsListRef.current.scrollHeight;
    }
  }, [comments]);

  // Convert raw content (with <@userId> tokens) to HTML with badge spans
  const contentToHtml = useCallback((text: string): string => {
    return text.replaceAll(/<@([^>]+)>/g, (_, uid) => {
      const name = membersMapRef.current.get(uid) ?? uid;
      return `<span class="comment-mention-badge" contenteditable="false" data-userid="${uid}">@${name}</span>`;
    });
  }, []);

  // Extract raw content from the contentEditable div innerHTML
  const htmlToContent = useCallback((html: string): string => {
    const div = document.createElement('div');
    div.innerHTML = html;
    div.querySelectorAll<HTMLElement>('.comment-mention-badge').forEach((badge) => {
      const userId = badge.dataset.userid;
      if (userId) badge.replaceWith(`<@${userId}>`);
    });
    return div.innerText;
  }, []);

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const raw = editorRef.current ? htmlToContent(editorRef.current.innerHTML) : newComment;
    const trimmed = raw.trim();
    if (!trimmed) return;
    onAddComment(trimmed);
    setNewComment('');
    setMentionQuery(null);
    if (editorRef.current) editorRef.current.innerHTML = '';
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
    if (e.key === 'Escape' && mentionQuery !== null) {
      setMentionQuery(null);
    }
  };

  const handleInput = useCallback(() => {
    if (!editorRef.current) return;
    const raw = htmlToContent(editorRef.current.innerHTML);
    setNewComment(raw);

    const text = editorRef.current.innerText;
    const atIndex = text.lastIndexOf('@');
    if (atIndex >= 0 && (atIndex === 0 || text[atIndex - 1] === ' ' || text[atIndex - 1] === '\n')) {
      const query = text.substring(atIndex + 1);
      if (!query.includes(' ') && !query.includes('\n')) {
        setMentionQuery(query);
        return;
      }
    }
    setMentionQuery(null);
  }, [htmlToContent]);

  const handleMentionSelect = useCallback((selection: MentionSelection) => {
    if (selection.kind !== 'user') {
      setMentionQuery(null);
      return;
    }
    const member = selection;
    if (!editorRef.current) return;
    membersMapRef.current.set(member.userId, member.name);

    const text = editorRef.current.innerText;
    const atIndex = text.lastIndexOf('@');
    if (atIndex >= 0) {
      const before = text.substring(0, atIndex);
      const newContent = `${before}<@${member.userId}> `;
      setNewComment(newContent);
      editorRef.current.innerHTML = contentToHtml(newContent) + '&nbsp;';

      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(editorRef.current);
      range.collapse(false);
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
    setMentionQuery(null);
  }, [contentToHtml]);

  const triggerMention = () => {
    if (!editorRef.current) return;
    editorRef.current.focus();
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      const textNode = document.createTextNode('@');
      range.insertNode(textNode);
      range.setStartAfter(textNode);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    } else {
      editorRef.current.innerHTML += '@';
    }
    setMentionQuery('');
  };

  const startEditing = (comment: TaskComment) => {
    setEditingId(comment.id);
    setEditContent(comment.content);
  };

  const saveEdit = (commentId: string) => {
    const trimmed = editContent.trim();
    if (trimmed && onUpdateComment) {
      onUpdateComment(commentId, trimmed);
    }
    setEditingId(null);
    setEditContent('');
  };

  const formatRelativeTime = (dateStr: string) => {
    const date = new Date(dateStr);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    if (diffMins < 1) return t('sweep.shared.justNow');
    if (diffMins < 60) return t('sweep.shared.minutesAgo', { count: diffMins });
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return t('sweep.shared.hoursAgo', { count: diffHours });
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 7) return t('sweep.shared.daysAgo', { count: diffDays });
    return format(date, 'MMM d');
  };

  // Sort comments oldest first (top to bottom chronological order)
  const sortedComments = [...comments].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );

  return (
    <div className="flex flex-col h-full gap-3">
      {/* Comment list - scrollable */}
      {sortedComments.length > 0 && (
        <div ref={commentsListRef} className="flex-1 min-h-0 overflow-y-auto space-y-2 -mx-2" style={{ scrollbarWidth: 'thin', scrollbarColor: '#d1d5db transparent' }}>
          {sortedComments.map((comment) => {
            const isOwn = currentUserId === comment.authorId;
            const initials = (comment.authorName || '?').slice(0, 2).toUpperCase();

            return (
              <div key={comment.id} className="flex gap-2 px-2 py-1.5 rounded-xl hover:bg-muted/30 group">
                <MemberAvatar
                  userId={comment.authorId}
                  name={comment.authorName}
                  picture={comment.authorAvatar}
                  alt={comment.authorName}
                  className="w-6 h-6 flex-shrink-0 mt-0.5"
                  fallbackClassName="text-[10px] font-medium text-muted-foreground"
                  fallback={initials}
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-medium text-foreground">{comment.authorName}</span>
                    <span className={cn("text-[10px] text-muted-foreground ml-auto transition-transform duration-200 ease-out", isOwn ? "group-hover:translate-x-[-2px]" : "translate-x-[10px]")}>{formatRelativeTime(comment.createdAt)}</span>
                    {isOwn && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="p-0.5 rounded-md hover:bg-muted text-muted-foreground opacity-0 group-hover:opacity-100 transition-all w-0 group-hover:w-auto overflow-hidden">
                            <EllipsisVertical className="h-3.5 w-3.5" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {onUpdateComment && (
                            <DropdownMenuItem onClick={() => startEditing(comment)}>
                              <Pencil />
                              {t('sweep.shared.edit')}
                            </DropdownMenuItem>
                          )}
                          {onDeleteComment && (
                            <>
                              {onUpdateComment && <DropdownMenuSeparator />}
                              <DropdownMenuItem variant="destructive" onClick={() => onDeleteComment(comment.id)}>
                                <Trash2 />
                                {t('sweep.shared.delete')}
                              </DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </div>
                  {editingId === comment.id ? (
                    <div className="mt-1">
                      <textarea
                        value={editContent}
                        onChange={(e) => setEditContent(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                            e.preventDefault();
                            saveEdit(comment.id);
                          }
                          if (e.key === 'Escape') {
                            setEditingId(null);
                            setEditContent('');
                          }
                        }}
                        className="w-full text-sm rounded-md px-2 py-1 border border-border bg-transparent outline-none focus:ring-1 focus:ring-primary resize-none"
                        rows={2}
                        autoFocus
                      />
                      <div className="flex items-center gap-1 mt-1">
                        <Button size="sm" variant="default" className="h-6 text-xs px-2" onClick={() => saveEdit(comment.id)}>
                          {t('sweep.shared.save')}
                        </Button>
                        <Button size="sm" variant="ghost" className="h-6 text-xs px-2" onClick={() => { setEditingId(null); setEditContent(''); }}>
                          {t('sweep.shared.cancel')}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground whitespace-pre-wrap break-words mt-0.5">
                      <CommentContent content={comment.content} membersMap={membersMapRef.current} />
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* New comment input */}
      <div className="flex-shrink-0">
        <style>{`
          .comment-mention-badge {
            display: inline-block;
            background: rgb(239 246 255);
            color: rgb(37 99 235);
            border-radius: 4px;
            padding: 2px 8px;
            font-weight: 500;
            font-size: 12px;
            line-height: 16px;
            height: 20px;
            vertical-align: middle;
            cursor: default;
            user-select: none;
          }
          .dark .comment-mention-badge {
            background: rgb(23 37 84);
            color: rgb(96 165 250);
          }
          .comment-editor:empty:before {
            content: attr(data-placeholder);
            color: #9ca3af;
            pointer-events: none;
          }
        `}</style>
        <div
          className="relative bg-white dark:bg-background border border-gray-200 dark:border-border rounded-[20px] p-[10px] w-full flex flex-col shadow-[0_1px_4px_-1px_rgba(0,0,0,0.03)] cursor-text overflow-visible"
          onClick={(e) => {
            const target = e.target as HTMLElement;
            if (!target.closest('button') && !target.closest('[role="dialog"]') && editorRef.current) {
              editorRef.current.focus();
            }
          }}
        >
          {mentionQuery !== null && (
            <div className="absolute bottom-full -left-px -right-px mb-3 z-50 [&>div]:static [&>div]:mb-0 [&>div]:rounded-xl">
              <MentionAutocomplete query={mentionQuery} onSelect={handleMentionSelect} onDismiss={() => setMentionQuery(null)} />
            </div>
          )}
          <div
            ref={editorRef}
            contentEditable
            data-placeholder={t('sweep.shared.writeACommentPlaceholder')}
            onInput={handleInput}
            onKeyDown={handleKeyDown}
            className="comment-editor w-full bg-transparent text-[15px] text-gray-900 dark:text-foreground placeholder:text-gray-500 dark:placeholder:text-muted-foreground outline-none resize-none min-h-[40px] flex-1 pl-[9px] pt-[7px] pb-3 max-h-[200px] overflow-y-auto whitespace-pre-wrap break-words"
            style={{ scrollbarWidth: 'thin', scrollbarColor: 'rgba(200,200,200,0.3) transparent' }}
          />
          <div className="flex items-center justify-between mt-auto">
            <div className="flex items-center gap-0">
              <Button variant="ghost" type="button" className="p-1.5 text-gray-500 hover:text-gray-700 dark:text-muted-foreground dark:hover:text-foreground hover:bg-gray-100 dark:hover:bg-accent rounded-lg transition-colors" title={t('sweep.shared.addAttachment')}>
                <Plus className="h-[18px] w-[18px]" />
              </Button>
              <Popover open={emojiPickerOpen} onOpenChange={setEmojiPickerOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="ghost"
                    type="button"
                    className={cn(
                      "p-1.5 rounded-lg transition-colors",
                      emojiPickerOpen
                        ? "bg-gray-100 dark:bg-accent text-gray-700 dark:text-foreground"
                        : "text-gray-500 hover:text-gray-700 dark:text-muted-foreground dark:hover:text-foreground hover:bg-gray-100 dark:hover:bg-accent"
                    )}
                    title={t('sweep.shared.emoji')}
                  >
                    <Smile className="h-[18px] w-[18px]" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="start" side="top" sideOffset={8} className="w-[370px] p-0">
                  <EmojiPicker onSelect={(emoji) => {
                    if (editorRef.current) {
                      editorRef.current.focus();
                      const sel = window.getSelection();
                      if (sel && sel.rangeCount > 0) {
                        const range = sel.getRangeAt(0);
                        range.insertNode(document.createTextNode(emoji));
                        range.collapse(false);
                      } else {
                        editorRef.current.innerText += emoji;
                      }
                      setNewComment(htmlToContent(editorRef.current.innerHTML));
                    }
                    setEmojiPickerOpen(false);
                  }} />
                </PopoverContent>
              </Popover>
              <Button variant="ghost" type="button" onClick={triggerMention} className="p-1.5 text-gray-500 hover:text-gray-700 dark:text-muted-foreground dark:hover:text-foreground hover:bg-gray-100 dark:hover:bg-accent rounded-lg transition-colors" title={t('sweep.shared.mentionSomeone')}>
                <AtSign className="h-[18px] w-[18px]" />
              </Button>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                type="button"
                disabled={!newComment.trim()}
                onClick={() => handleSubmit()}
                className={cn(
                  'w-8 h-8 rounded-[12px] flex items-center justify-center transition-all',
                  newComment.trim()
                    ? 'bg-primary text-primary-foreground hover:bg-primary/90'
                    : 'bg-gray-300 dark:bg-muted text-gray-500 dark:text-muted-foreground cursor-not-allowed'
                )}
                title={t('sweep.shared.sendComment')}
              >
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth="2.5" stroke="currentColor" className={cn("h-[15px] w-[15px]", newComment.trim() ? "text-primary-foreground" : "text-gray-500 dark:text-muted-foreground")}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 10.5 12 3m0 0 7.5 7.5M12 3v18" />
                </svg>
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

type EditorFormatKind = 'bold' | 'italic' | 'strike' | 'code' | 'highlight' | 'ul' | 'ol';

const EXEC_COMMANDS: Record<Exclude<EditorFormatKind, 'code' | 'highlight'>, string> = {
  bold: 'bold',
  italic: 'italic',
  strike: 'strikeThrough',
  ul: 'insertUnorderedList',
  ol: 'insertOrderedList',
};

function execListOrInlineCommand(kind: Exclude<EditorFormatKind, 'code' | 'highlight'>): void {
  runEditorCommand(EXEC_COMMANDS[kind]);
}

function placeCaretAfter(sel: Selection, node: Node): void {
  const range = document.createRange();
  range.setStartAfter(node);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

/**
 * Wrap the current selection in a `code` / `mark` tag, or unwrap it when the
 * caret is already inside one. execCommand has no portable way to do this so
 * we handle it manually. Returns false when there is no selection at all.
 */
function toggleWrapperTag(tagName: 'code' | 'mark'): boolean {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return false;
  const anchorNode = sel.anchorNode;
  const wrapperEl = anchorNode instanceof HTMLElement
    ? anchorNode.closest(tagName)
    : anchorNode?.parentElement?.closest(tagName);
  if (wrapperEl) {
    const textNode = document.createTextNode(wrapperEl.textContent || '');
    wrapperEl.replaceWith(textNode);
    placeCaretAfter(sel, textNode);
  } else if (!sel.isCollapsed) {
    const range = sel.getRangeAt(0);
    const fragment = range.extractContents();
    const wrapper = document.createElement(tagName);
    if (tagName === 'code') {
      wrapper.className = 'bg-muted text-[0.85em] px-1 py-0.5 rounded font-mono';
    } else {
      wrapper.className = 'bg-yellow-200 dark:bg-yellow-400/30 text-inherit rounded px-0.5';
    }
    wrapper.appendChild(fragment);
    range.insertNode(wrapper);
    placeCaretAfter(sel, wrapper);
  }
  return true;
}

/**
 * Inline-editable description field with file upload support.
 * Click to edit, blur or Cmd+Enter to save (Enter for new line).
 * Paste or drop images/files to upload and insert inline.
 */
export function DescriptionField({
  taskId,
  description,
  onUpdate,
}: Readonly<{
  taskId: string;
  description?: string;
  onUpdate: (taskId: string, data: TaskUpdateData) => void;
}>) {
  const t = useTranslations();
  const [isEditing, setIsEditing] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [activeFormats, setActiveFormats] = useState<Set<string>>(new Set());
  // Local mirror of the description so saves are optimistic — on blur we
  // commit to `localDescription` immediately; the display renders from that,
  // so nothing flashes back to the stale parent prop while the API call is in
  // flight.
  const [localDescription, setLocalDescription] = useState(description || '');
  const editorRef = useRef<HTMLDivElement>(null);
  // Keep the latest HTML in a ref so we don't have to re-render the contentEditable
  // on every keystroke (which would move the caret).
  const currentHtmlRef = useRef(description || '');

  // Sync from prop on genuine prop changes only (not on edit-mode transitions).
  const isEditingRef = useRef(isEditing);
  useEffect(() => { isEditingRef.current = isEditing; }, [isEditing]);
  useEffect(() => {
    if (isEditingRef.current) return;
    setLocalDescription(description || '');
  }, [description]);

  const { uploadFile, isUploading, progress, currentFileName } = useFileUpload({
    folder: 'projects',
    entityType: 'task',
    entityId: taskId,
    onError: (error) => toast.error(error),
  });

  // Load initial content into the contentEditable div when entering edit mode.
  // We intentionally don't re-run on `description` changes while editing, so
  // React never wipes the caret position out from under the user.
  useEffect(() => {
    if (!isEditing) {
      currentHtmlRef.current = localDescription || '';
      return;
    }
    const el = editorRef.current;
    if (!el) return;
    el.innerHTML = descriptionToHtml(localDescription || '');
    currentHtmlRef.current = el.innerHTML;
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditing]);

  // Recompute which formats apply to the current selection. Runs on
  // selectionchange, input, and after format commands. Defined before
  // `applyFormat` below, which depends on it.
  const updateActiveFormats = useCallback(() => {
    if (!editorRef.current) return;
    if (!editorRef.current.contains(document.activeElement)) return;
    const next = new Set<string>();
    if (isEditorCommandActive('bold')) next.add('bold');
    if (isEditorCommandActive('italic')) next.add('italic');
    if (isEditorCommandActive('strikeThrough')) next.add('strike');
    // <code> / <mark> aren't execCommands — detect by ancestor walk.
    const sel = window.getSelection();
    const anchor = sel?.anchorNode;
    const codeEl = anchor instanceof HTMLElement
      ? anchor.closest('code')
      : anchor?.parentElement?.closest('code');
    if (codeEl && editorRef.current.contains(codeEl)) next.add('code');
    const markEl = anchor instanceof HTMLElement
      ? anchor.closest('mark')
      : anchor?.parentElement?.closest('mark');
    if (markEl && editorRef.current.contains(markEl)) next.add('highlight');
    if (isEditorCommandActive('insertUnorderedList')) next.add('ul');
    if (isEditorCommandActive('insertOrderedList')) next.add('ol');
    setActiveFormats(next);
  }, []);

  useEffect(() => {
    if (!isEditing) return;
    document.addEventListener('selectionchange', updateActiveFormats);
    return () => document.removeEventListener('selectionchange', updateActiveFormats);
  }, [isEditing, updateActiveFormats]);

  // Apply a formatting command to the current selection. Mirrors the pattern
  // used by weldchat's message-input — straight `document.execCommand` for
  // WYSIWYG (bold text appears bold as you type, no `**` markers).
  const applyFormat = useCallback((kind: EditorFormatKind) => {
    const el = editorRef.current;
    if (!el) return;
    el.focus();

    // `code` and `highlight` wrap selections in a specific tag (code / mark)
    // and toggle off when the caret is already inside one. execCommand has no
    // portable way to do this so we handle it manually.
    if (kind === 'code' || kind === 'highlight') {
      if (!toggleWrapperTag(kind === 'code' ? 'code' : 'mark')) return;
    } else {
      execListOrInlineCommand(kind);
    }

    currentHtmlRef.current = el.innerHTML;
    // After an execCommand the selection state may flip — refresh the toolbar
    // highlights immediately so the pressed button reflects reality.
    updateActiveFormats();
  }, [updateActiveFormats]);

  // Insert uploaded files inline. Images are rendered as <img>, other files as
  // a link. Runs against the contentEditable editor — uses execCommand so the
  // caret position is honoured.
  const insertAtCursor = useCallback((kind: 'image' | 'link', url: string, name: string) => {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    const html = kind === 'image'
      ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(name)}" />`
      : `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(name)}</a>`;
    runEditorCommand('insertHTML', html);
    currentHtmlRef.current = el.innerHTML;
  }, []);

  const handleUploadFiles = useCallback(async (files: FileList | null) => {
    if (!files) return;
    for (const file of Array.from(files)) {
      if (file.size > 25 * 1024 * 1024) {
        toast.error(t('sweep.shared.fileSizeExceedsLimit', { name: file.name, limit: '25MB' }));
        continue;
      }
      const result = await uploadFile(file);
      if (result) {
        const isImage = result.mimeType.startsWith('image/');
        insertAtCursor(isImage ? 'image' : 'link', result.url, result.fileName);
      }
    }
  }, [uploadFile, insertAtCursor, t]);

  const handlePaste = useCallback((e: React.ClipboardEvent<HTMLDivElement>) => {
    const items = e.clipboardData?.items;
    // Image / file paste — intercept and upload
    if (items) {
      const files: File[] = [];
      for (const item of items) {
        if (item.kind === 'file') {
          const file = item.getAsFile();
          if (file) files.push(file);
        }
      }
      if (files.length > 0) {
        e.preventDefault();
        const dt = new DataTransfer();
        files.forEach(f => dt.items.add(f));
        void handleUploadFiles(dt.files);
        return;
      }
    }
    // Plain text paste — strip formatting so pasted HTML doesn't bring in
    // unwanted styles from other apps.
    e.preventDefault();
    const text = e.clipboardData?.getData('text/plain') ?? '';
    runEditorCommand('insertText', text);
  }, [handleUploadFiles]);

  const handleSave = () => {
    const html = (editorRef.current?.innerHTML ?? currentHtmlRef.current).trim();
    // Treat "empty" contentEditable (just <br>) as no description.
    const isEmpty = html === '' || html === '<br>' || html === '<div><br></div>';
    const next = isEmpty ? '' : html;
    if (next !== (localDescription || '')) {
      setLocalDescription(next); // optimistic — display renders from this
      onUpdate(taskId, { description: next || undefined });
    }
    setIsEditing(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // Cmd/Ctrl+Enter to save, plain Enter for new line
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      handleSave();
    }
    if (e.key === 'Escape') {
      setIsEditing(false);
    }
  };

  // Shared styles for the text box in BOTH display and edit modes — same
  // padding, font size, line-height, wrapping. Only min-height and contentEditable
  // flip. This is the critical invariant: anything different between the two
  // versions will cause a visible shift when the user clicks to start editing.
  const textBoxClass =
    'w-full text-sm leading-[1.5] px-2 py-1.5 bg-transparent outline-none break-words whitespace-pre-wrap [&_strong]:font-semibold [&_em]:italic [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:rounded [&_code]:text-[0.85em] [&_code]:font-mono [&_mark]:bg-yellow-200 [&_mark]:dark:bg-yellow-400/30 [&_mark]:text-inherit [&_mark]:rounded [&_mark]:px-0.5 [&_a]:text-primary [&_a]:underline [&_a]:hover:text-primary/80 [&_img]:max-w-full [&_img]:max-h-[300px] [&_img]:rounded-md [&_img]:my-1 [&_img]:inline-block [&_p]:m-0';

  // Compute the HTML to render in display mode. Mirrors the editor's load path
  // (`descriptionToHtml`) so the rendered output is literally identical — no
  // ReactMarkdown middle layer, no extra wrapper div, no color differences.
  const displayHtml = localDescription ? descriptionToHtml(localDescription) : '';

  // One shared outer wrapper across display + edit so the text's horizontal
  // and vertical position is identical — clicking to edit only changes the
  // border colour / reveals the toolbar, it never shifts the content.
  const readOnlyView = displayHtml ? (
    <div
      className={cn(textBoxClass, 'min-h-[32px] text-muted-foreground')}
      dangerouslySetInnerHTML={{ __html: displayHtml }}
    />
  ) : (
    <div className={cn(textBoxClass, 'min-h-[32px] text-muted-foreground')}>
      {t('sweep.shared.addDescriptionEllipsis')}
    </div>
  );

  return (
    <div
      className={cn(
        'relative w-full rounded-md border transition-colors overflow-hidden',
        isEditing
          ? 'border-gray-200 dark:border-border focus-within:ring-1 focus-within:ring-primary focus-within:border-primary'
          : 'border-transparent hover:border-gray-200 dark:hover:border-gray-700 cursor-pointer',
        isDraggingFile && 'ring-1 ring-primary/30',
      )}
      role={isEditing ? undefined : 'button'}
      tabIndex={isEditing ? undefined : 0}
      onClick={() => {
        if (!isEditing) setIsEditing(true);
      }}
      onKeyDown={(e) => {
        // Keyboard entry into edit mode; once editing, the editor handles its own keys.
        if (isEditing || e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          setIsEditing(true);
        }
      }}
      onDragOver={(e) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); setIsDraggingFile(true); } }}
      onDragLeave={(e) => { e.preventDefault(); setIsDraggingFile(false); }}
      onDrop={(e) => { e.preventDefault(); setIsDraggingFile(false); if (e.dataTransfer?.files?.length) void handleUploadFiles(e.dataTransfer.files); }}
    >
      {isEditing ? (
        <>
          <div
            ref={editorRef}
            contentEditable
            suppressContentEditableWarning
            onInput={(e) => {
              currentHtmlRef.current = (e.currentTarget as HTMLDivElement).innerHTML;
            }}
            onBlur={handleSave}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            data-placeholder={t('sweep.shared.addDescriptionPlaceholder')}
            className={cn(
              textBoxClass,
              'min-h-[96px] empty:before:content-[attr(data-placeholder)] empty:before:text-muted-foreground',
            )}
          />
          {/* Formatting toolbar — onMouseDown + preventDefault keeps the
              editor focused so handleSave doesn't fire from a blur. */}
          <div className="flex items-center gap-0.5 px-1.5 py-1 border-t border-gray-200 dark:border-border">
            {([
              { key: 'bold', icon: Bold, label: t('sweep.shared.formatBold') },
              { key: 'italic', icon: Italic, label: t('sweep.shared.formatItalic') },
              { key: 'strike', icon: Strikethrough, label: t('sweep.shared.formatStrikethrough') },
              { key: 'highlight', icon: Highlighter, label: t('sweep.shared.formatHighlight') },
              { key: 'code', icon: Code, label: t('sweep.shared.formatCode') },
              { key: 'ul', icon: List, label: t('sweep.shared.formatBulletList') },
              { key: 'ol', icon: ListOrdered, label: t('sweep.shared.formatNumberedList') },
            ] as const).map(({ key, icon: Icon, label }) => {
              const isActive = activeFormats.has(key);
              return (
                <Button
                  variant="ghost"
                  size="icon"
                  key={key}
                  type="button"
                  title={label}
                  aria-label={label}
                  aria-pressed={isActive}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyFormat(key);
                  }}
                  className={cn(
                    'inline-flex items-center justify-center h-7 w-7 rounded transition-colors',
                    isActive
                      ? 'bg-muted text-foreground'
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                  )}
                >
                  <Icon className="h-4 w-4" />
                </Button>
              );
            })}
          </div>
          {isUploading && currentFileName && (
            <div className="flex items-center gap-2 px-2 py-1 text-xs text-muted-foreground">
              <span className="truncate">{t('sweep.shared.uploadingFile', { name: currentFileName })}</span>
              <div className="w-16 h-1 bg-muted rounded-full overflow-hidden flex-shrink-0">
                <div className="h-full bg-primary transition-all" style={{ width: `${progress}%` }} />
              </div>
            </div>
          )}
          {isDraggingFile && (
            <div className="absolute inset-0 flex items-center justify-center bg-primary/5 rounded-md pointer-events-none">
              <div className="flex items-center gap-1.5 text-xs text-primary">
                <Upload className="h-3.5 w-3.5" />
                {t('sweep.shared.dropFilesHere')}
              </div>
            </div>
          )}
        </>
      ) : (
        readOnlyView
      )}
    </div>
  );
}
