import {
  Building,
  Briefcase,
  User,
  MessageSquare,
  CheckSquare,
  FolderKanban,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { TranslationNamespaces } from '@weldsuite/i18n/types';

/** The `settings.customFields` strings the type labels come from. */
type CustomFieldStrings = TranslationNamespaces['settings']['customFields'];

export interface EntityTypeConfig {
  value: keyof CustomFieldStrings['entityTypes'];
  icon: LucideIcon;
  module: string;
}

export const ENTITY_TYPES: EntityTypeConfig[] = [
  { value: 'company', icon: Building, module: 'CRM' },
  { value: 'person', icon: User, module: 'CRM' },
  { value: 'opportunity', icon: Briefcase, module: 'CRM' },
  // Conversation fields are set by WeldDesk workflows (set_conversation_attribute);
  // authoring them here gives that step's picker a definition to choose.
  { value: 'conversation', icon: MessageSquare, module: 'WeldDesk' },
  // Values sync through flow-api's task create/PATCH and show in the task panel's Details list.
  { value: 'task', icon: CheckSquare, module: 'WeldFlow' },
  // Stored in custom_field_values only (projects have no blob column); edited in
  // the project's Settings › General page.
  { value: 'project', icon: FolderKanban, module: 'WeldFlow' },
  // No `employee`: the HR team makes those in WeldHR's own settings, which also
  // say who may see each of them (app/weldhr/settings/components/custom-fields-tab.tsx).
] as const;

export const FIELD_TYPES = [
  'text',
  'textarea',
  'number',
  'date',
  'boolean',
  'single_select',
  'multi_select',
  'url',
  'email',
  'phone',
  'currency',
  'rating',
  'file',
  'user_ref',
  'entity_ref',
] as const satisfies ReadonlyArray<keyof CustomFieldStrings['fieldTypes']>;

export function getEntityTypeConfig(value: string): EntityTypeConfig | undefined {
  return ENTITY_TYPES.find(et => et.value === value);
}

/** The object type's name, or the raw value for a type this catalog does not know. */
export function getEntityTypeLabel(ts: CustomFieldStrings, value: string): string {
  return (ts.entityTypes as Record<string, string>)[value] ?? value;
}

/** The field type's name, or the raw value for a type this catalog does not know. */
export function getFieldTypeLabel(ts: CustomFieldStrings, value: string): string {
  return (ts.fieldTypes as Record<string, string>)[value] ?? value;
}
