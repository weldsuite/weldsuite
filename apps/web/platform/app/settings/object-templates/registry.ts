import { Building, User } from 'lucide-react';
import { COMPANY_FIELDS } from '@/app/weldcrm/companies/config/company-field-catalog';
import { PERSON_FIELDS } from '@/app/weldcrm/people/config/person-field-catalog';
import type { TemplateEntityRegistration, TemplateFieldSpec } from './types';

/**
 * Single source of truth for which object types support templates.
 *
 * To add a new templated object:
 *   1. Create a field catalog (`TemplateFieldSpec[]`) inside your module.
 *   2. Append a registration entry here.
 *
 * The settings UI, quick-add dialogs, payload builder, and the template
 * engine all read from this registry — no other files need to change.
 */
export const TEMPLATE_REGISTRATIONS: readonly TemplateEntityRegistration[] = [
  {
    value: 'company',
    icon: Building,
    fields: COMPANY_FIELDS,
    defaultFields: [
      'name',
      'email',
      'phone',
      'website',
      'industry',
      'ownerId',
      'accountManagerId',
      'status',
      'lifecycleStage',
      'vatNumber',
      'registrationNumber',
    ],
  },
  {
    value: 'person',
    icon: User,
    fields: PERSON_FIELDS,
    defaultFields: [
      'firstName',
      'lastName',
      'email',
      'directPhone',
      'mobilePhone',
      'title',
      'department',
      'ownerId',
      'accountManagerId',
      'status',
      'lifecycleStage',
      'preferredLanguage',
      'linkedinUrl',
    ],
  },
] as const;

export function getRegistration(value: string): TemplateEntityRegistration | undefined {
  return TEMPLATE_REGISTRATIONS.find((r) => r.value === value);
}

/** The object type's plural name for the entity picker, in the active language. */
export function getRegistrationLabel(
  names: Readonly<Record<string, string>>,
  value: string,
): string {
  return names[value] ?? value;
}

export function getFieldSpec(entityType: string, slug: string): TemplateFieldSpec | undefined {
  return getRegistration(entityType)?.fields.find((f) => f.slug === slug);
}

export function getRequiredBuiltinSlugs(entityType: string): string[] {
  return (getRegistration(entityType)?.fields ?? [])
    .filter((f) => f.required)
    .map((f) => f.slug);
}

export function getDefaultSlugs(entityType: string): string[] {
  return getRegistration(entityType)?.defaultFields ?? [];
}
