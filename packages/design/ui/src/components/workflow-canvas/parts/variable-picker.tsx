"use client"

import * as React from 'react';
import { useState, useMemo } from 'react';
import { Input } from '../../input';
import { Button } from '../../button';
import { ScrollArea } from '../../scroll-area';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '../../popover';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '../../collapsible';
import {
  Variable,
  Search,
  ChevronRight,
  Zap,
  GitBranch,
  Settings,
  Globe,
} from 'lucide-react';
import { cn } from '../../../lib/utils';
import { fillTemplate } from '../../../lib/ui-text';
import { useUiLabels, type UiLabels } from '../../../providers/ui-labels-provider';
import { WORKFLOW_CANVAS_LABELS } from '../../../providers/ui-labels-defaults';

// Types for variable structure
export interface VariableGroup {
  id: string;
  label: string;
  icon: React.ReactNode;
  variables: VariableItem[];
}

export interface VariableItem {
  path: string;
  label: string;
  type?: 'string' | 'number' | 'boolean' | 'object' | 'array';
  description?: string;
}

/** The picker's text in full (`UiLabels.workflowCanvas.variablePicker`). */
export type VariablePickerText = UiLabels['workflowCanvas']['variablePicker'];
type StepOutputKey = keyof VariablePickerText['stepOutputs'];
type TriggerFieldKey = keyof VariablePickerText['triggerFields'];

/** Text a host passes for one picker; whatever it leaves out comes from `UiLabelsProvider`. */
export interface VariablePickerLabels {
  searchPlaceholder?: string;
  clickToInsertHint?: string;
  noVariablesFound?: string;
  insertButton?: string;
  variablesButton?: string;
  /** Group of one step's outputs. `{index}` counts from 1, `{name}` is the step's name. */
  stepGroup?: string;
  groups?: {
    workflowVariables?: string;
    environment?: string;
    triggerData?: string;
  };
  triggerFields?: Partial<Record<TriggerFieldKey, string>>;
  stepOutputs?: Partial<Record<StepOutputKey, string>>;
}

export interface VariablePickerProps {
  trigger: React.ReactNode;
  onSelect: (variable: string) => void;
  triggerType?: string;
  steps?: Array<{
    id: string;
    name: string;
    type: string;
  }>;
  workflowVariables?: Array<{
    name: string;
    type?: string;
  }>;
  extraVariableGroups?: VariableGroup[];
  excludeGroups?: string[];
  /**
   * Fields the trigger delivers beyond its fixed ones.
   * - `entity_event`: the record's fields (paths relative to the record, e.g.
   *   `firstName`), listed as `trigger.record.<path>` in place of the
   *   whole-record object entries, which can only be inserted into text as
   *   "[object Object]".
   * - `workflow_complete`: the previous run's step outputs, with paths relative
   *   to the trigger (`output.<stepId>.<field>`).
   */
  triggerRecordFields?: VariableItem[];
  className?: string;
  labels?: VariablePickerLabels;
}

/** `labels` over `base`, key by key (the nested groups too). */
export function resolveVariablePickerLabels(
  base: VariablePickerText,
  labels: VariablePickerLabels = {},
): VariablePickerText {
  return {
    ...base,
    ...labels,
    groups: { ...base.groups, ...labels.groups },
    triggerFields: { ...base.triggerFields, ...labels.triggerFields },
    stepOutputs: { ...base.stepOutputs, ...labels.stepOutputs },
  };
}

const DEFAULT_TEXT: VariablePickerText = WORKFLOW_CANVAS_LABELS.variablePicker;

type OutputDef = { path: string; key: StepOutputKey; type: NonNullable<VariableItem['type']> };

const STEP_OUTPUTS: Record<string, OutputDef[]> = {
  send_email: [
    { path: 'success', key: 'success', type: 'boolean' },
    { path: 'messageId', key: 'messageId', type: 'string' },
    { path: 'from', key: 'senderEmail', type: 'string' },
  ],
  http_request: [
    { path: 'status', key: 'statusCode', type: 'number' },
    { path: 'body', key: 'responseBody', type: 'object' },
    { path: 'headers', key: 'responseHeaders', type: 'object' },
    { path: 'ok', key: 'success', type: 'boolean' },
  ],
  create_record: [
    { path: 'created', key: 'created', type: 'boolean' },
    { path: 'record', key: 'createdRecord', type: 'object' },
    { path: 'record.id', key: 'recordId', type: 'string' },
  ],
  create_contact: [
    { path: 'contactId', key: 'contactId', type: 'string' },
    { path: 'name', key: 'contactName', type: 'string' },
    { path: 'email', key: 'contactEmail', type: 'string' },
    { path: 'created', key: 'created', type: 'boolean' },
  ],
  update_contact: [
    { path: 'contactId', key: 'contactId', type: 'string' },
    { path: 'name', key: 'contactName', type: 'string' },
    { path: 'email', key: 'contactEmail', type: 'string' },
  ],
  create_lead: [
    { path: 'leadId', key: 'leadId', type: 'string' },
    { path: 'name', key: 'leadName', type: 'string' },
    { path: 'email', key: 'leadEmail', type: 'string' },
  ],
  create_deal: [
    { path: 'dealId', key: 'dealId', type: 'string' },
    { path: 'name', key: 'dealName', type: 'string' },
    { path: 'stage', key: 'stage', type: 'string' },
    { path: 'status', key: 'status', type: 'string' },
  ],
  move_deal_stage: [
    { path: 'dealId', key: 'dealId', type: 'string' },
    { path: 'stageId', key: 'stageId', type: 'string' },
    { path: 'status', key: 'status', type: 'string' },
  ],
  log_activity: [
    { path: 'activityId', key: 'activityId', type: 'string' },
    { path: 'type', key: 'activityType', type: 'string' },
    { path: 'subject', key: 'subject', type: 'string' },
  ],
  post_chat_message: [
    { path: 'messageId', key: 'messageId', type: 'string' },
    { path: 'channelId', key: 'channelId', type: 'string' },
  ],
  create_task: [
    { path: 'taskId', key: 'taskId', type: 'string' },
    { path: 'number', key: 'taskNumber', type: 'number' },
    { path: 'key', key: 'taskKey', type: 'string' },
    { path: 'projectId', key: 'projectId', type: 'string' },
    { path: 'title', key: 'taskTitle', type: 'string' },
    { path: 'url', key: 'taskUrl', type: 'string' },
  ],
  // WeldMerge: the issue the step created, changed or commented on.
  'merge.create_issue': [
    { path: 'issueId', key: 'issueId', type: 'string' },
    { path: 'issueKey', key: 'issueKey', type: 'string' },
  ],
  'merge.update_issue': [
    { path: 'issueId', key: 'issueId', type: 'string' },
    { path: 'issueKey', key: 'issueKey', type: 'string' },
  ],
  'merge.update_finding': [
    { path: 'findingId', key: 'findingId', type: 'string' },
    { path: 'ok', key: 'success', type: 'boolean' },
  ],
  'merge.comment_on_issue': [
    { path: 'issueId', key: 'issueId', type: 'string' },
    { path: 'issueKey', key: 'issueKey', type: 'string' },
    { path: 'commentId', key: 'commentId', type: 'string' },
  ],
  // `created` is false when the step added to the conversation with the same external id.
  create_conversation: [
    { path: 'success', key: 'success', type: 'boolean' },
    { path: 'created', key: 'created', type: 'boolean' },
    { path: 'conversationId', key: 'conversationId', type: 'string' },
    { path: 'conversationNumber', key: 'conversationNumber', type: 'number' },
    { path: 'state', key: 'state', type: 'string' },
    { path: 'priority', key: 'priority', type: 'string' },
    { path: 'assigneeId', key: 'assigneeId', type: 'string' },
  ],
  // WeldMail: the email with its conversation, and the reply a step sent.
  read_email: [
    { path: 'subject', key: 'subject', type: 'string' },
    { path: 'text', key: 'emailText', type: 'string' },
    { path: 'conversation', key: 'emailConversation', type: 'string' },
    { path: 'fromEmail', key: 'senderEmail', type: 'string' },
    { path: 'fromName', key: 'senderName', type: 'string' },
    { path: 'replyTo', key: 'replyAddress', type: 'string' },
    { path: 'mailbox', key: 'mailbox', type: 'string' },
    { path: 'messageCount', key: 'emailCount', type: 'number' },
    { path: 'sentCount', key: 'emailsSent', type: 'number' },
    { path: 'hasAttachments', key: 'hasAttachments', type: 'boolean' },
    { path: 'isAutomatic', key: 'isAutomatic', type: 'boolean' },
    { path: 'id', key: 'messageId', type: 'string' },
  ],
  reply_email: [
    { path: 'success', key: 'success', type: 'boolean' },
    { path: 'messageId', key: 'messageId', type: 'string' },
    { path: 'to', key: 'replyAddress', type: 'string' },
    { path: 'subject', key: 'subject', type: 'string' },
  ],
  read_web_pages: [
    { path: 'text', key: 'pageText', type: 'string' },
    { path: 'pages', key: 'webPages', type: 'array' },
    { path: 'count', key: 'count', type: 'number' },
  ],
  // The alert as ticket fields; `success` is false when the payload has neither an id nor a title.
  parse_alert: [
    { path: 'success', key: 'success', type: 'boolean' },
    { path: 'source', key: 'source', type: 'string' },
    { path: 'externalId', key: 'externalId', type: 'string' },
    { path: 'title', key: 'title', type: 'string' },
    { path: 'message', key: 'message', type: 'string' },
    { path: 'severity', key: 'severity', type: 'string' },
    { path: 'priority', key: 'priority', type: 'string' },
    { path: 'state', key: 'state', type: 'string' },
    { path: 'resolved', key: 'resolved', type: 'boolean' },
    { path: 'url', key: 'link', type: 'string' },
    { path: 'tags', key: 'tags', type: 'string' },
  ],
  create_customer: [
    { path: 'created', key: 'created', type: 'boolean' },
    { path: 'customerId', key: 'customerId', type: 'string' },
    { path: 'name', key: 'customerName', type: 'string' },
    { path: 'email', key: 'customerEmail', type: 'string' },
  ],
  update_record: [
    { path: 'updated', key: 'updated', type: 'boolean' },
    { path: 'record', key: 'updatedRecord', type: 'object' },
    { path: 'record.id', key: 'recordId', type: 'string' },
  ],
  delete_record: [{ path: 'deleted', key: 'deleted', type: 'boolean' }],
  query_data: [
    { path: 'records', key: 'records', type: 'array' },
    { path: 'count', key: 'count', type: 'number' },
  ],
  condition: [
    { path: 'passed', key: 'passed', type: 'boolean' },
    { path: 'value', key: 'checkedValue', type: 'string' },
  ],
  transform: [{ path: 'result', key: 'transformedData', type: 'object' }],
  set_variable: [
    { path: 'name', key: 'variableName', type: 'string' },
    { path: 'value', key: 'variableValue', type: 'string' },
  ],
  loop: [{ path: 'count', key: 'itemCount', type: 'number' }],
  delay: [
    { path: 'delayed', key: 'delayed', type: 'boolean' },
    { path: 'duration', key: 'duration', type: 'string' },
  ],
  // An approval: the decision a following condition branches on.
  manual_step: [
    { path: 'approved', key: 'approved', type: 'boolean' },
    { path: 'decision', key: 'decision', type: 'string' },
    { path: 'comment', key: 'comment', type: 'string' },
    { path: 'decidedBy', key: 'decidedById', type: 'string' },
    { path: 'decidedByName', key: 'decidedBy', type: 'string' },
    { path: 'decidedAt', key: 'decidedAt', type: 'string' },
  ],
  send_notification: [
    { path: 'sent', key: 'sent', type: 'boolean' },
    { path: 'notificationIds', key: 'notificationIds', type: 'array' },
    { path: 'count', key: 'notificationCount', type: 'number' },
    { path: 'skipped', key: 'skippedRecipients', type: 'number' },
  ],
  assign_conversation: [
    { path: 'success', key: 'success', type: 'boolean' },
    { path: 'conversationId', key: 'conversationId', type: 'string' },
    { path: 'strategy', key: 'strategy', type: 'string' },
  ],
  tag_conversation: [
    { path: 'success', key: 'success', type: 'boolean' },
    { path: 'tags', key: 'updatedTags', type: 'array' },
  ],
  change_conversation_status: [
    { path: 'success', key: 'success', type: 'boolean' },
    { path: 'status', key: 'newStatus', type: 'string' },
  ],
  send_reply: [
    { path: 'success', key: 'success', type: 'boolean' },
    { path: 'messageId', key: 'messageId', type: 'string' },
  ],
};

const DEFAULT_STEP_OUTPUT: OutputDef[] = [{ path: 'result', key: 'result', type: 'object' }];

/**
 * What a step of this type outputs, as paths under `steps.<id>.`. The labels
 * come from `outputLabels` (`UiLabels.workflowCanvas.variablePicker.stepOutputs`),
 * English when left out.
 */
export function getStepOutputVariables(
  stepType: string,
  outputLabels?: Partial<Record<StepOutputKey, string>>,
): VariableItem[] {
  const defs = Object.hasOwn(STEP_OUTPUTS, stepType) ? (STEP_OUTPUTS[stepType] ?? DEFAULT_STEP_OUTPUT) : DEFAULT_STEP_OUTPUT;
  return defs.map(({ path, key, type }) => ({
    path,
    label: outputLabels?.[key] ?? DEFAULT_TEXT.stepOutputs[key],
    type,
  }));
}

type TriggerDef = { path: string; key: TriggerFieldKey; type: NonNullable<VariableItem['type']> };

const TRIGGER_OUTPUTS: Record<string, TriggerDef[]> = {
  manual: [
    { path: 'userId', key: 'userId', type: 'string' },
    { path: 'timestamp', key: 'timestamp', type: 'string' },
  ],
  schedule: [
    { path: 'scheduledTime', key: 'scheduledTime', type: 'string' },
    { path: 'scheduledTimeLocal', key: 'scheduledTimeLocal', type: 'string' },
    { path: 'runId', key: 'runId', type: 'string' },
  ],
  webhook: [
    { path: 'body', key: 'requestBody', type: 'object' },
    { path: 'headers', key: 'requestHeaders', type: 'object' },
    { path: 'query', key: 'queryParameters', type: 'object' },
    { path: 'method', key: 'httpMethod', type: 'string' },
  ],
  entity_event: [
    { path: 'entity', key: 'entityType', type: 'string' },
    { path: 'event', key: 'eventType', type: 'string' },
    { path: 'recordId', key: 'recordId', type: 'string' },
    { path: 'record', key: 'recordData', type: 'object' },
    { path: 'record.email', key: 'recordEmail', type: 'string' },
    { path: 'previousRecord', key: 'previousData', type: 'object' },
    { path: 'changes', key: 'changedFields', type: 'object' },
  ],
  integration_event: [
    { path: 'provider', key: 'provider', type: 'string' },
    { path: 'event', key: 'event', type: 'string' },
    { path: 'payload', key: 'eventPayload', type: 'object' },
  ],
  workflow_complete: [
    { path: 'sourceWorkflowName', key: 'sourceWorkflowName', type: 'string' },
    { path: 'sourceWorkflowId', key: 'sourceWorkflowId', type: 'string' },
    { path: 'sourceExecutionId', key: 'sourceExecutionId', type: 'string' },
    { path: 'status', key: 'completionStatus', type: 'string' },
  ],
  api: [
    { path: 'data', key: 'apiRequestData', type: 'object' },
    { path: 'triggeredBy', key: 'api', type: 'string' },
  ],
  feed: [
    { path: 'title', key: 'feedItemTitle', type: 'string' },
    { path: 'text', key: 'feedItemText', type: 'string' },
    { path: 'link', key: 'feedItemLink', type: 'string' },
    { path: 'change', key: 'feedItemChange', type: 'string' },
    { path: 'publishedAt', key: 'feedItemPublished', type: 'string' },
    { path: 'updatedAt', key: 'feedItemUpdated', type: 'string' },
    { path: 'author', key: 'feedItemAuthor', type: 'string' },
    { path: 'itemId', key: 'feedItemId', type: 'string' },
    { path: 'feedTitle', key: 'feedTitle', type: 'string' },
    { path: 'feedUrl', key: 'feedUrl', type: 'string' },
  ],
};

const DEFAULT_TRIGGER_OUTPUT: TriggerDef[] = [{ path: 'data', key: 'triggerData', type: 'object' }];

function getTriggerVariables(
  triggerType: string | undefined,
  fieldLabels: VariablePickerText['triggerFields'],
  recordFields?: VariableItem[],
): VariableItem[] {
  const toItem = ({ path, key, type }: TriggerDef): VariableItem => ({ path, label: fieldLabels[key], type });

  if (triggerType === 'entity_event' && recordFields) {
    // The record's own fields replace the whole-record objects.
    return [
      ...(TRIGGER_OUTPUTS.entity_event ?? []).slice(0, 3).map(toItem),
      ...recordFields.map((field) => ({ ...field, path: `record.${field.path}` })),
    ];
  }

  const defs = triggerType && Object.hasOwn(TRIGGER_OUTPUTS, triggerType)
    ? (TRIGGER_OUTPUTS[triggerType] ?? DEFAULT_TRIGGER_OUTPUT)
    : DEFAULT_TRIGGER_OUTPUT;
  const items = defs.map(toItem);
  // A workflow_complete trigger's step outputs: listed per step when the host passes them (see `triggerRecordFields`).
  if (triggerType === 'workflow_complete') items.push(...(recordFields ?? []));
  return items;
}

export function buildAllVariables({
  triggerType,
  steps = [],
  workflowVariables = [],
  extraVariableGroups = [],
  excludeGroups = [],
  triggerRecordFields,
  labels = {},
}: {
  triggerType?: string;
  steps?: Array<{ id: string; name: string; type: string }>;
  workflowVariables?: Array<{ name: string; type?: string }>;
  extraVariableGroups?: VariableGroup[];
  excludeGroups?: string[];
  triggerRecordFields?: VariableItem[];
  /** Over the English defaults; pass `UiLabels.workflowCanvas.variablePicker` (or the host's) for another language. */
  labels?: VariablePickerLabels;
}): Array<VariableItem & { group: string }> {
  const text = resolveVariablePickerLabels(DEFAULT_TEXT, labels);
  const items: Array<VariableItem & { group: string }> = [];
  const triggerGroupLabel = text.groups.triggerData;

  if (!excludeGroups.includes('trigger')) {
    const triggerVars = getTriggerVariables(triggerType, text.triggerFields, triggerRecordFields);
    for (const v of triggerVars) {
      items.push({ ...v, path: `trigger.${v.path}`, group: triggerGroupLabel });
    }
  }

  for (const g of extraVariableGroups) {
    for (const v of g.variables) {
      items.push({ ...v, group: g.label });
    }
  }

  steps.forEach((step, index) => {
    const stepVars = getStepOutputVariables(step.type, text.stepOutputs);
    const group = fillTemplate(text.stepGroup, { index: index + 1, name: step.name });
    for (const v of stepVars) {
      items.push({ ...v, path: `steps.${step.id}.${v.path}`, group });
    }
  });

  if (!excludeGroups.includes('variables')) {
    for (const v of workflowVariables) {
      items.push({
        path: `variables.${v.name}`,
        label: v.name,
        type: (v.type as VariableItem['type']) || 'string',
        group: text.groups.workflowVariables,
      });
    }
  }

  if (!excludeGroups.includes('env')) {
    items.push({ path: 'env.NODE_ENV', label: text.groups.environment, type: 'string', group: text.groups.environment });
  }

  return items;
}

export function VariablePicker({
  trigger,
  onSelect,
  triggerType,
  steps = [],
  workflowVariables = [],
  extraVariableGroups = [],
  excludeGroups = [],
  triggerRecordFields,
  className,
  labels: labelsProp,
}: Readonly<VariablePickerProps>) {
  const base = useUiLabels().workflowCanvas.variablePicker;
  const labels = useMemo(() => resolveVariablePickerLabels(base, labelsProp), [base, labelsProp]);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [expandedGroups, setExpandedGroups] = useState<string[]>(['trigger']);

  const variableGroups = useMemo<VariableGroup[]>(() => {
    const groups: VariableGroup[] = [];

    if (!excludeGroups.includes('trigger')) {
      const triggerVars = getTriggerVariables(triggerType, labels.triggerFields, triggerRecordFields);
      groups.push({
        id: 'trigger',
        label: labels.groups.triggerData,
        icon: <Zap className="h-4 w-4 text-yellow-500" />,
        variables: triggerVars.map((v) => ({ ...v, path: `trigger.${v.path}` })),
      });
    }

    groups.push(...extraVariableGroups);

    steps.forEach((step, index) => {
      const stepVars = getStepOutputVariables(step.type, labels.stepOutputs);
      groups.push({
        id: `step_${step.id}`,
        label: fillTemplate(labels.stepGroup, { index: index + 1, name: step.name }),
        icon: <GitBranch className="h-4 w-4 text-blue-500" />,
        variables: stepVars.map((v) => ({ ...v, path: `steps.${step.id}.${v.path}` })),
      });
    });

    if (!excludeGroups.includes('variables') && workflowVariables.length > 0) {
      groups.push({
        id: 'variables',
        label: labels.groups.workflowVariables,
        icon: <Settings className="h-4 w-4 text-purple-500" />,
        variables: workflowVariables.map((v) => ({
          path: `variables.${v.name}`,
          label: v.name,
          type: (v.type as VariableItem['type']) || 'string',
        })),
      });
    }

    if (!excludeGroups.includes('env')) {
      groups.push({
        id: 'env',
        label: labels.groups.environment,
        icon: <Globe className="h-4 w-4 text-green-500" />,
        variables: [{ path: 'env.NODE_ENV', label: labels.groups.environment, type: 'string' as const }],
      });
    }

    return groups;
  }, [triggerType, steps, workflowVariables, extraVariableGroups, excludeGroups, triggerRecordFields, labels]);

  const filteredGroups = useMemo(() => {
    if (!search) return variableGroups;
    const searchLower = search.toLocaleLowerCase();
    return variableGroups
      .map((group) => ({
        ...group,
        variables: group.variables.filter(
          (v) =>
            v.path.toLocaleLowerCase().includes(searchLower) ||
            v.label.toLocaleLowerCase().includes(searchLower)
        ),
      }))
      .filter((group) => group.variables.length > 0);
  }, [variableGroups, search]);

  const toggleGroup = (groupId: string) => {
    setExpandedGroups((prev) =>
      prev.includes(groupId) ? prev.filter((id) => id !== groupId) : [...prev, groupId]
    );
  };

  const handleSelect = (path: string) => {
    onSelect(`{{${path}}}`);
    setOpen(false);
    setSearch('');
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent className={cn('w-80 p-0', className)} align="start" side="bottom">
        <div className="p-2 border-b">
          <div className="relative">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={labels.searchPlaceholder}
              className="pl-8 h-8"
            />
          </div>
        </div>

        <ScrollArea className="h-[300px]">
          <div className="p-1">
            {filteredGroups.map((group) => (
              <Collapsible
                key={group.id}
                open={expandedGroups.includes(group.id) || !!search}
                onOpenChange={() => toggleGroup(group.id)}
              >
                <CollapsibleTrigger asChild>
                  <button className="w-full flex items-center gap-2 px-2 py-1.5 text-sm font-medium hover:bg-muted rounded-md">
                    <ChevronRight
                      className={cn(
                        'h-4 w-4 transition-transform',
                        (expandedGroups.includes(group.id) || search) && 'rotate-90'
                      )}
                    />
                    {group.icon}
                    <span className="truncate">{group.label}</span>
                    <span className="ml-auto text-xs text-muted-foreground">{group.variables.length}</span>
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className="ml-4 pl-2 border-l">
                    {group.variables.map((variable) => (
                      <button
                        key={variable.path}
                        onClick={() => handleSelect(variable.path)}
                        className="w-full flex items-center justify-between gap-2 px-2 py-1.5 text-sm hover:bg-muted rounded-md group"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Variable className="h-3 w-3 text-muted-foreground shrink-0" />
                          <span className="truncate">{variable.label}</span>
                        </div>
                        <code className="text-xs text-muted-foreground bg-muted px-1 rounded shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
                          {/* i18n-ignore: a type name, shown as code */}
                          {variable.type || 'any'}
                        </code>
                      </button>
                    ))}
                  </div>
                </CollapsibleContent>
              </Collapsible>
            ))}

            {filteredGroups.length === 0 && (
              <div className="px-4 py-8 text-center text-sm text-muted-foreground">
                {labels.noVariablesFound}
              </div>
            )}
          </div>
        </ScrollArea>

        <div className="p-2 border-t bg-muted/30">
          <p className="text-xs text-muted-foreground text-center">
            {labels.clickToInsertHint}{' '}
            <code className="bg-muted px-1 rounded">{'{{path}}'}</code>
          </p>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function VariablePickerButton({
  onSelect,
  labels = {},
  ...props
}: Readonly<Omit<VariablePickerProps, 'trigger'>>) {
  const defaultButton = useUiLabels().workflowCanvas.variablePicker.variablesButton;
  const variablesButton = labels.variablesButton ?? defaultButton;
  return (
    <VariablePicker
      {...props}
      onSelect={onSelect}
      labels={labels}
      trigger={
        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs gap-1">
          <Variable className="h-3 w-3" />
          {variablesButton}
        </Button>
      }
    />
  );
}
