// i18n-ignore-file: label is the required fallback next to labelKey, which is what is shown
import type { TemplateFieldOption, TemplateFieldSpec } from '@/app/settings/object-templates/types';
import { useCustomerStatusOptions } from '@/hooks/queries/use-weldcrm-customer-statuses';
import { useLanguageOptions, useLifecycleStageOptions } from '@/components/objects/_shared/crm-field-options';

/** The built-in statuses plus the workspace's own, as the record panels list them. */
function useStatusOptions(): TemplateFieldOption[] {
  return useCustomerStatusOptions().options;
}

/**
 * Built-in fields a company and a person have in common, with the labels and
 * choices of their record panels. The slugs are keys of both
 * `createCompanySchema` and `createPersonSchema`.
 */
export const CRM_SHARED_FIELDS: TemplateFieldSpec[] = [
  // A new record belongs to whoever creates it, so Owner is never empty.
  { slug: 'ownerId', label: 'Owner', labelKey: 'sweep.entities.fieldOwner', group: 'ownership', inputType: 'member', clearable: false },
  { slug: 'accountManagerId', label: 'Manager', labelKey: 'sweep.entities.fieldManager', group: 'ownership', inputType: 'member' },

  { slug: 'status', label: 'Status', labelKey: 'sweep.entities.fieldStatus', group: 'lifecycle', inputType: 'select', useOptions: useStatusOptions },
  { slug: 'lifecycleStage', label: 'Lifecycle', labelKey: 'sweep.entities.fieldLifecycle', group: 'lifecycle', inputType: 'select', useOptions: useLifecycleStageOptions },

  { slug: 'preferredLanguage', label: 'Language', labelKey: 'sweep.entities.fieldLanguage', group: 'preferences', inputType: 'select', useOptions: useLanguageOptions },
];
