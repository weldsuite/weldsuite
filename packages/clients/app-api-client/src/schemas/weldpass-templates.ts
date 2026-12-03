/**
 * WeldPass item templates: a base type (login, note or card) and the custom
 * fields a new item starts with. Creating from a template copies its fields
 * into the item, which is on its own from then on: editing or deleting the
 * template changes no item.
 *
 * Built-in templates ship with every client, from `weldpass-templates.json`
 * (the native apps get it through `pnpm mobile:generate`). Their names and
 * field labels are translated by the client: `@weldsuite/i18n`
 * (`weldpass.passwords.builtInTemplates`) on the web, and
 * `apps/mobile-shared/strings/weldpass` (`builtInTemplates`) in the native apps. A
 * workspace's own templates come from `GET /api/weldpass/templates`.
 */

import catalog from './weldpass-templates.json';
import {
  MAX_CUSTOM_FIELDS,
  customFieldKindOf,
  type WeldPassCustomFieldKind,
  type WeldPassItemType,
} from './weldpass-passwords';
import type { WeldPassCustomField, WeldPassTemplate } from '../domains/weldpass-passwords';

export interface BuiltinTemplateField {
  id: string;
  kind: WeldPassCustomFieldKind;
}

export interface BuiltinTemplate {
  /** A slug (`server`): what an item made from it keeps in `templateId`. */
  id: string;
  type: WeldPassItemType;
  /** A lucide icon name. */
  icon: string;
  fields: readonly BuiltinTemplateField[];
}

/** The built-in templates, in the order the picker shows them. */
export const WELDPASS_BUILTIN_TEMPLATES = catalog.templates as readonly BuiltinTemplate[];

/**
 * The icons a workspace template can have (lucide names). The native apps
 * map each to an icon of their own; a name they don't know shows the base
 * type's icon.
 */
export const WELDPASS_TEMPLATE_ICONS: readonly string[] = catalog.icons;

export function builtinTemplate(id: string | null | undefined): BuiltinTemplate | undefined {
  return id ? WELDPASS_BUILTIN_TEMPLATES.find((template) => template.id === id) : undefined;
}

/** A field as the item form edits it. */
export interface CustomFieldFormValue {
  id: string;
  label: string;
  kind: WeldPassCustomFieldKind;
  value: string;
}

/** A template as the "Start from" picker offers it: built-in or the workspace's. */
export interface TemplateChoice {
  id: string;
  name: string;
  /** A lucide icon name, or null for the base type's icon. */
  icon: string | null;
  type: WeldPassItemType;
  fields: readonly { id: string; label: string; kind: WeldPassCustomFieldKind }[];
  builtIn: boolean;
}

/** How a client names a built-in template and labels its fields, in its own language. */
export interface BuiltinTemplateText {
  name: (templateId: string) => string;
  label: (templateId: string, fieldId: string) => string;
}

/** The built-in templates as picker choices. */
export function builtinTemplateChoices(text: BuiltinTemplateText): TemplateChoice[] {
  return WELDPASS_BUILTIN_TEMPLATES.map((template) => ({
    id: template.id,
    name: text.name(template.id),
    icon: template.icon,
    type: template.type,
    fields: template.fields.map((field) => ({
      id: field.id,
      kind: field.kind,
      label: text.label(template.id, field.id),
    })),
    builtIn: true,
  }));
}

/** A workspace template as a picker choice. A kind this build doesn't know becomes text. */
export function workspaceTemplateChoice(template: WeldPassTemplate): TemplateChoice {
  return {
    id: template.id,
    name: template.name,
    icon: template.icon,
    type: template.type,
    fields: template.fields.map((field) => ({
      id: field.id,
      label: field.label,
      kind: customFieldKindOf(field.kind),
    })),
    builtIn: false,
  };
}

/** The picker's templates: built-in first, then the workspace's by name. */
export function templateChoices(
  text: BuiltinTemplateText,
  workspace: readonly WeldPassTemplate[],
): TemplateChoice[] {
  const own = [...workspace]
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
    .map(workspaceTemplateChoice);
  return [...builtinTemplateChoices(text), ...own];
}

/**
 * The icon to show for an item made from `templateId`: the template's, or
 * null for the base type's (no template, or one that was deleted).
 */
export function templateIconOf(
  templateId: string | null | undefined,
  workspace: readonly WeldPassTemplate[],
): string | null {
  if (!templateId) return null;
  const builtIn = builtinTemplate(templateId);
  if (builtIn) return builtIn.icon;
  return workspace.find((template) => template.id === templateId)?.icon ?? null;
}

const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/**
 * A new field's id: eight random characters. Unique within an item is all
 * it needs, and a template's own ids stay as they are when copied.
 */
export function newCustomFieldId(taken: readonly { id: string }[] = []): string {
  const used = new Set(taken.map((field) => field.id));
  const bytes = new Uint8Array(8);
  for (;;) {
    crypto.getRandomValues(bytes);
    const id = Array.from(bytes, (byte) => ID_ALPHABET.charAt(byte % ID_ALPHABET.length)).join('');
    if (!used.has(id)) return id;
  }
}

/** A template's fields as an item starts with them: empty values. */
export function templateFormFields(choice: TemplateChoice): CustomFieldFormValue[] {
  return choice.fields.map((field) => ({ ...field, value: '' }));
}

/**
 * The fields after switching the item's start to `next` (null: a plain
 * login, note or card). Fields that have a value stay; empty ones go; then
 * `next`'s fields are added, except one whose id is already there.
 */
export function switchTemplateFields(
  current: readonly CustomFieldFormValue[],
  next: TemplateChoice | null,
): CustomFieldFormValue[] {
  const kept = current.filter((field) => field.value.trim() !== '');
  if (!next) return kept;
  const ids = new Set(kept.map((field) => field.id));
  const added = templateFormFields(next).filter((field) => !ids.has(field.id));
  return [...kept, ...added].slice(0, MAX_CUSTOM_FIELDS);
}

/** The item's custom fields as the form edits them. A kind this build doesn't know becomes text. */
export function customFieldsToForm(
  fields: readonly WeldPassCustomField[] | undefined,
): CustomFieldFormValue[] {
  return (fields ?? []).map((field) => ({
    id: field.id,
    label: field.label,
    kind: customFieldKindOf(field.kind),
    value: field.value,
  }));
}
