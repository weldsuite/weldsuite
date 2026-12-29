"use client"

import * as React from 'react';
import { memo } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  Mail,
  MailOpen,
  BookOpen,
  Globe,
  Clock,
  GitBranch,
  Repeat,
  Variable,
  Wand2,
  Plus,
  Building2,
  Pencil,
  Trash2,
  Search,
  Bell,
  Code,
  Sparkles,
  FileSearch,
  FileText,
  Box,
  UserPlus,
  Tag,
  CircleDot,
  ArrowUpCircle,
  Reply,
  StickyNote,
  Ticket,
  Shield,
  Star,
  MessageSquareText,
  ListChecks,
  ClipboardList,
  Bot,
  UserCheck,
  Tags,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { fillTemplate, pluralText } from '../../lib/ui-text';
import { useUiLabels, type UiLabels } from '../../providers/ui-labels-provider';
import type { ActionNodeData } from './flow-utils';
import { SetupRequiredBadge, StepCard, StepCardPlaceholder, STEP_HANDLE_CLASS, type StepCardState } from './parts/step-card';
import { EmailStepCard } from './parts/email-step-card';

// Imported by the condition node from here.
export { SetupRequiredBadge };
import { asText } from '@weldsuite/text';

const actionIcons: Record<string, React.ElementType> = {
  send_email: Mail,
  read_email: MailOpen,
  reply_email: Reply,
  read_web_pages: BookOpen,
  http_request: Globe,
  delay: Clock,
  condition: GitBranch,
  loop: Repeat,
  set_variable: Variable,
  transform_data: Wand2,
  create_record: Plus,
  create_customer: Building2,
  update_record: Pencil,
  delete_record: Trash2,
  query_data: Search,
  send_notification: Bell,
  run_script: Code,
  ai_generate: Sparkles,
  ai_classify: Tags,
  ai_extract: FileSearch,
  ai_summarize: FileText,
  assign_conversation: UserPlus,
  tag_conversation: Tag,
  change_conversation_status: CircleDot,
  change_priority: ArrowUpCircle,
  send_reply: Reply,
  add_internal_note: StickyNote,
  create_ticket_from_conversation: Ticket,
  apply_sla: Shield,
  trigger_csat: Star,
  send_message: MessageSquareText,
  send_choices: ListChecks,
  collect_input: ClipboardList,
  ai_agent: Bot,
  manual_step: UserCheck,
};

// Node data with optional per-node text; `UiLabels.workflowCanvas.actionNode` fills the rest.
interface ActionNodeDataExtended extends ActionNodeData {
  labels?: {
    categoryLabels?: Record<string, string>;
    noDescription?: string;
    defaultCategory?: string;
    subAgent?: string;
    /** `{to}`: the recipient. */
    descTo?: string;
    /** `{entityType}`: the entity's name. */
    descEntity?: string;
  };
}

type ActionNodeLabels = NonNullable<ActionNodeDataExtended['labels']>;
type ActionConfig = Record<string, unknown>;

/** What the describers read: the node's own labels over the app's. */
interface DescribeContext {
  labels: ActionNodeLabels;
  text: UiLabels['workflowCanvas']['actionNode'];
  entities: Record<string, { label: string } | undefined>;
  locale: string;
}

const DELAY_UNITS = ['days', 'hours', 'minutes', 'seconds'] as const;

function describeDelay(config: ActionConfig, { text, locale }: DescribeContext): string | null {
  const unit = DELAY_UNITS.find((u) => config[u]);
  if (!unit) return null;
  const raw = asText(config[unit]);
  const count = Number(raw);
  // A variable (`{{trigger.days}}`) has no count to pick a plural form for.
  const duration = raw.trim() !== '' && Number.isFinite(count)
    ? pluralText(locale, count, text.delayUnits[unit])
    : fillTemplate(text.delayUnits[unit].other, { count: raw });
  return fillTemplate(text.wait, { duration });
}

function describeEntityAction(config: ActionConfig, { labels, entities }: DescribeContext): string | null {
  const entity = config.entityType || config.entity;
  if (!entity) return null;
  const raw = asText(entity);
  const name = Object.hasOwn(entities, raw) ? (entities[raw]?.label ?? raw) : raw;
  return fillTemplate(labels.descEntity || '{entityType}', { entityType: name });
}

// Type-specific one-line summaries; each returns null when its config lacks the needed field.
const ACTION_DESCRIBERS: Record<string, (config: ActionConfig, context: DescribeContext) => string | null> = {
  send_email: (config, { labels, text }) =>
    config.to ? fillTemplate(labels.descTo || text.to, { to: asText(config.to) }) : null,
  http_request: (config) =>
    config.url ? `${asText(config.method ?? 'GET')} ${asText(config.url)}` : null,
  delay: describeDelay,
  create_customer: (config) =>
    typeof config.name === 'string' && config.name ? config.name : null,
  create_record: describeEntityAction,
  update_record: describeEntityAction,
  delete_record: describeEntityAction,
  query_data: describeEntityAction,
};

function getActionDescription(nodeData: ActionNodeDataExtended, context: DescribeContext): string {
  const fallback = context.labels.noDescription || context.text.notConfigured;
  if (nodeData.step?.description) return nodeData.step.description;
  if (nodeData.step?.summary) return nodeData.step.summary;
  const config = nodeData.step?.config as ActionConfig | undefined;
  if (!config || Object.keys(config).length === 0) return fallback;
  if (typeof config.description === 'string') return config.description;
  const describe = Object.hasOwn(ACTION_DESCRIBERS, nodeData.actionType)
    ? ACTION_DESCRIBERS[nodeData.actionType]
    : undefined;
  return describe?.(config, context) ?? fallback;
}

function ActionNodeComponent({ data, selected }: NodeProps) {
  const nodeData = data as ActionNodeDataExtended;
  const labels = nodeData.labels || {};
  const uiLabels = useUiLabels();
  const text = uiLabels.workflowCanvas.actionNode;
  const actionCategoryLabels: Record<string, string> = labels.categoryLabels || text.categories;

  const Icon = actionIcons[nodeData.actionType] || Box;
  const needsConfig = !nodeData.isConfigured;
  const addStepLabel = nodeData.addStepLabel ?? uiLabels.workflowCanvas.canvas.addStep;

  const categoryLabel = actionCategoryLabels[nodeData.actionType] || labels.defaultCategory || text.defaultCategory;
  const description = getActionDescription(nodeData, {
    labels,
    text,
    entities: uiLabels.workflowCanvas.entityTypeSelect.entities,
    locale: uiLabels.locale,
  });

  let cardState: StepCardState = 'default';
  if (selected) cardState = 'selected';
  else if (needsConfig) cardState = 'attention';

  return (
    <div
      className={cn('group/node relative cursor-pointer', nodeData.isLastNode && 'pb-12 -mb-12')}
    >
      <div className="relative">
        {needsConfig && <SetupRequiredBadge label={nodeData.setupRequiredLabel} />}
        <Handle type="target" position={Position.Top} className="!bg-transparent !border-0" style={{ top: 0, width: 0, height: 0, minWidth: 0, minHeight: 0 }} />
        {nodeData.actionType === 'send_email' ? (
          <EmailStepCard
            icon={Icon}
            title={nodeData.label}
            typeLabel={categoryLabel}
            preview={nodeData.step?.emailPreview}
            config={nodeData.step?.config}
            state={cardState}
            onClick={() => nodeData.onSelect?.()}
          />
        ) : (
          <StepCard
            as="button"
            icon={Icon}
            title={nodeData.label}
            typeLabel={categoryLabel}
            summary={description}
            state={cardState}
            onClick={() => nodeData.onSelect?.()}
          />
        )}

        {nodeData.actionType === 'ai_agent' && (
          <div className="absolute top-1/2 -translate-y-1/2 left-full hidden lg:flex items-center">
            <div className="w-5 border-t border-dashed border-border" />
            <button
              onClick={(e) => { e.stopPropagation(); nodeData.onAddSubAgent?.(nodeData.step.id); }}
              className="h-7 px-2.5 rounded-lg border border-dashed border-border bg-white dark:bg-background hover:border-foreground/30 hover:bg-accent flex items-center gap-1.5 transition-colors"
            >
              <Plus className="w-3.5 h-3.5 text-muted-foreground" />
              <span className="text-[11px] font-medium text-muted-foreground whitespace-nowrap">{labels.subAgent || text.subAgent}</span>
            </button>
          </div>
        )}

        <Handle type="source" position={Position.Bottom} className={cn(STEP_HANDLE_CLASS, '!z-10 !invisible lg:!visible')} style={{ bottom: '1px' }} />

        {nodeData.actionType === 'ai_agent' && (
          <Handle type="source" position={Position.Right} id="subagents" className="!w-2.5 !h-2.5 !bg-white dark:!bg-background !border-[1.5px] !border-border !right-0" />
        )}
      </div>

      {nodeData.onAddStep && nodeData.isLastNode && !nodeData.showAddPlaceholder && (
        <>
          <div className="absolute left-1/2 -translate-x-1/2 bottom-8 w-px h-5 border-l border-dashed border-border hidden lg:block" />
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); nodeData.onAddStep?.(nodeData.nodeId); }}
            className={cn(
              'absolute left-1/2 -translate-x-1/2 bottom-1.5 h-7 pl-1.5 pr-2.5 rounded-md hidden lg:flex items-center gap-1 whitespace-nowrap transition-colors',
              'text-[11px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              'bg-background text-muted-foreground border border-border',
              'group-hover/node:bg-foreground group-hover/node:text-background group-hover/node:border-transparent',
            )}
          >
            <Plus className="w-3 h-3" />
            {addStepLabel}
          </button>
        </>
      )}

      {nodeData.onAddStep && (
        <div className="lg:hidden relative z-10 flex flex-col items-center -mt-[14px]">
          <button
            type="button"
            aria-label={addStepLabel}
            title={addStepLabel}
            onClick={(e) => { e.stopPropagation(); nodeData.onAddStep?.(nodeData.nodeId); }}
            className="w-7 h-7 rounded-full bg-foreground/80 hover:bg-foreground active:bg-foreground flex items-center justify-center transition-all"
          >
            <Plus className="w-3.5 h-3.5 text-background" />
          </button>
        </div>
      )}
    </div>
  );
}

export const ActionNode = memo(ActionNodeComponent);

// Placeholder Node - Shows where new step will be added
function PlaceholderNodeComponent(_props: NodeProps) {
  return (
    <div className="relative">
      <Handle type="target" position={Position.Top} className="!bg-transparent !border-0" style={{ top: 0, width: 0, height: 0, minWidth: 0, minHeight: 0 }} />
      <StepCardPlaceholder />
    </div>
  );
}

export const PlaceholderNode = memo(PlaceholderNodeComponent);
