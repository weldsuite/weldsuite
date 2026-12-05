// i18n-ignore-file: label is the required fallback next to labelKey, which is what is shown
import type { TemplateFieldSpec } from '@/app/settings/object-templates/types';
import { CRM_SHARED_FIELDS } from '@/app/weldcrm/config/shared-field-catalog';

/**
 * Built-in Person fields available to object templates.
 *
 * Slugs must match `createPersonSchema` keys so quick-add can use them
 * directly as form field names. Custom-field slugs are appended at runtime
 * with a `cf:` prefix.
 */
export const PERSON_FIELDS: TemplateFieldSpec[] = [
  { slug: 'firstName', label: 'First Name', labelKey: 'people.fieldCatalog.firstName', group: 'identity', inputType: 'text', maxLength: 100 },
  { slug: 'lastName', label: 'Last Name', labelKey: 'people.fieldCatalog.lastName', group: 'identity', inputType: 'text', maxLength: 100 },

  { slug: 'email', label: 'Email', labelKey: 'sweep.entities.fieldEmail', group: 'contact', inputType: 'email', maxLength: 255, wide: true },
  { slug: 'directPhone', label: 'Direct Phone', labelKey: 'people.fieldCatalog.directPhone', group: 'contact', inputType: 'phone', maxLength: 50 },
  { slug: 'mobilePhone', label: 'Mobile Phone', labelKey: 'people.fieldCatalog.mobilePhone', group: 'contact', inputType: 'phone', maxLength: 50 },
  { slug: 'linkedinUrl', label: 'LinkedIn', labelKey: 'sweep.entities.fieldLinkedIn', group: 'contact', inputType: 'url', maxLength: 500 },

  { slug: 'title', label: 'Job Title', labelKey: 'people.fieldCatalog.jobTitle', group: 'work', inputType: 'text', maxLength: 100 },
  { slug: 'department', label: 'Department', labelKey: 'people.fieldCatalog.department', group: 'work', inputType: 'text', maxLength: 100 },

  ...CRM_SHARED_FIELDS,
];
