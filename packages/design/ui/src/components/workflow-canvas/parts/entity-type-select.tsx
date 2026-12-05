"use client"

import * as React from 'react';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '../../select';
import {
  Users,
  Package,
  FolderKanban,
  HelpCircle,
  Mail,
  GitBranch,
  Globe,
} from 'lucide-react';
import { useUiLabels, type UiLabels } from '../../../providers/ui-labels-provider';
import { WORKFLOW_CANVAS_LABELS } from '../../../providers/ui-labels-defaults';

export interface EntityTypeOption {
  value: string;
  label: string;
  description?: string;
}

export interface EntityTypeGroup {
  id: string;
  label: string;
  icon: React.ReactNode;
  entities: EntityTypeOption[];
}

type EntityTypeText = UiLabels['workflowCanvas']['entityTypeSelect'];
type EntityGroupId = keyof EntityTypeText['groups'];
type EntityValue = keyof EntityTypeText['entities'];

/** Which record types each group lists; the text is in `EntityTypeText`. */
const ENTITY_GROUP_DEFS: Array<{ id: EntityGroupId; icon: React.ReactNode; entities: EntityValue[] }> = [
  {
    id: 'crm',
    icon: <Users className="h-4 w-4" />,
    entities: ['lead', 'customer', 'contact', 'opportunity', 'activity', 'pipeline_stage'],
  },
  {
    id: 'helpdesk',
    icon: <HelpCircle className="h-4 w-4" />,
    entities: ['ticket', 'ticket_message', 'department', 'canned_response'],
  },
  {
    id: 'inventory',
    icon: <Package className="h-4 w-4" />,
    entities: ['product'],
  },
  {
    id: 'projects',
    icon: <FolderKanban className="h-4 w-4" />,
    entities: ['project', 'task', 'milestone', 'time_entry', 'project_file', 'project_member'],
  },
  {
    id: 'mail',
    icon: <Mail className="h-4 w-4" />,
    entities: ['mail_account', 'mail_message', 'mail_folder', 'mail_template'],
  },
  {
    id: 'workflow',
    icon: <GitBranch className="h-4 w-4" />,
    entities: ['workflow', 'workflow_execution', 'workflow_variable'],
  },
  {
    id: 'host',
    icon: <Globe className="h-4 w-4" />,
    entities: ['host_domain'],
  },
];

/** The record-type groups with their text from `text` (`UiLabels.workflowCanvas.entityTypeSelect`). */
export function getEntityTypeGroups(text: EntityTypeText = WORKFLOW_CANVAS_LABELS.entityTypeSelect): EntityTypeGroup[] {
  return ENTITY_GROUP_DEFS.map((group) => ({
    id: group.id,
    label: text.groups[group.id],
    icon: group.icon,
    entities: group.entities.map((value) => ({ value, ...text.entities[value] })),
  }));
}

/** The groups in English; `getEntityTypeGroups` takes the app's text. */
export const ENTITY_TYPE_GROUPS: EntityTypeGroup[] = getEntityTypeGroups();

export const ALL_ENTITY_TYPES = ENTITY_TYPE_GROUPS.flatMap((g) => g.entities);

export function getEntityType(value: string): EntityTypeOption | undefined {
  return ALL_ENTITY_TYPES.find((e) => e.value === value);
}

export function getEntityGroup(value: string): EntityTypeGroup | undefined {
  return ENTITY_TYPE_GROUPS.find((g) => g.entities.some((e) => e.value === value));
}

interface EntityTypeSelectProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  allowedGroups?: string[];
  labels?: {
    placeholder?: string;
    groups?: Record<string, string>;
    entities?: Record<string, { label: string; description?: string }>;
  };
}

export function EntityTypeSelect({
  value,
  onChange,
  placeholder,
  disabled = false,
  className,
  allowedGroups,
  labels = {},
}: Readonly<EntityTypeSelectProps>) {
  const baseText = useUiLabels().workflowCanvas.entityTypeSelect;
  const baseGroups = getEntityTypeGroups(baseText);
  const basePlaceholder = baseText.placeholder;
  const translatedGroups = baseGroups.map((g) => {
    const groupLabels = labels.groups || {};
    const entityLabels = labels.entities || {};
    return {
      ...g,
      label: groupLabels[g.id] ?? g.label,
      entities: g.entities.map((e) => ({
        ...e,
        label: entityLabels[e.value]?.label ?? e.label,
        description: entityLabels[e.value]?.description ?? e.description,
      })),
    };
  });

  const groups = allowedGroups
    ? translatedGroups.filter((g) => allowedGroups.includes(g.id))
    : translatedGroups;

  const resolvedPlaceholder = placeholder ?? labels.placeholder ?? basePlaceholder;
  const selectedEntity = translatedGroups.flatMap((g) => g.entities).find((e) => e.value === value);

  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger className={className}>
        <SelectValue placeholder={resolvedPlaceholder}>
          {selectedEntity ? selectedEntity.label : resolvedPlaceholder}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {groups.map((group) => (
          <SelectGroup key={group.id}>
            <SelectLabel className="flex items-center gap-2">
              {group.icon}
              {group.label}
            </SelectLabel>
            {group.entities.map((entity) => (
              <SelectItem key={entity.value} value={entity.value}>
                <div className="flex flex-col">
                  <span>{entity.label}</span>
                  {entity.description && (
                    <span className="text-xs text-muted-foreground">{entity.description}</span>
                  )}
                </div>
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}
