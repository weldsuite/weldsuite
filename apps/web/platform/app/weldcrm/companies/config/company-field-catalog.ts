// i18n-ignore-file: label is the required fallback next to labelKey, which is what is shown
import type { TemplateFieldSpec } from '@/app/settings/object-templates/types';
import { CRM_SHARED_FIELDS } from '@/app/weldcrm/config/shared-field-catalog';

/**
 * Built-in Company fields available to object templates.
 *
 * The slug must match the API key on `createCompanySchema` so the quick-add
 * dialog uses it directly as a form field name. Custom fields are appended
 * at runtime by the template renderer with a `cf:` prefix.
 */
export const COMPANY_FIELDS: TemplateFieldSpec[] = [
  { slug: 'name', label: 'Name', labelKey: 'sweep.entities.fieldName', group: 'identity', inputType: 'text', required: true, maxLength: 255, wide: true },
  { slug: 'tradingName', label: 'Trading Name', labelKey: 'companies.fieldCatalog.tradingName', group: 'identity', inputType: 'text', maxLength: 255 },
  { slug: 'registrationNumber', label: 'Registration Number', labelKey: 'companies.fieldCatalog.registrationNumber', group: 'identity', inputType: 'text', maxLength: 100 },
  { slug: 'vatNumber', label: 'VAT Number', labelKey: 'companies.fieldCatalog.vatNumber', group: 'identity', inputType: 'text', maxLength: 50 },

  { slug: 'email', label: 'Email', labelKey: 'sweep.entities.fieldEmail', group: 'contact', inputType: 'email', maxLength: 255 },
  { slug: 'phone', label: 'Phone', labelKey: 'sweep.entities.fieldPhone', group: 'contact', inputType: 'phone', maxLength: 50 },
  { slug: 'mobile', label: 'Mobile', labelKey: 'sweep.entities.fieldMobile', group: 'contact', inputType: 'phone', maxLength: 50 },
  { slug: 'website', label: 'Website', labelKey: 'sweep.entities.fieldWebsite', group: 'contact', inputType: 'url', maxLength: 500 },

  { slug: 'industry', label: 'Industry', labelKey: 'sweep.entities.fieldIndustry', group: 'profile', inputType: 'text', maxLength: 100 },
  { slug: 'employeeCount', label: 'Employees', labelKey: 'sweep.entities.fieldEmployees', group: 'profile', inputType: 'text', maxLength: 50 },

  ...CRM_SHARED_FIELDS,
];
