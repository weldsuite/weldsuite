/**
 * Built-in customer status options — the five locked statuses every workspace
 * starts with. Custom statuses (workspace-defined) live alongside these in the
 * `crm_customer_statuses` table; the settings page renders both lists.
 *
 * Moved here from the now-retired `app/weldcrm/customers/lib/constants.ts`
 * during the Companies/People migration so the settings surface can stay
 * alive while the customer pages are removed.
 */

export const CUSTOMER_STATUS_OPTIONS: Array<{
  value: string;
  color: string;
}> = [
  { value: 'prospect', color: 'blue' },
  { value: 'active', color: 'green' },
  { value: 'inactive', color: 'gray' },
  { value: 'churned', color: 'red' },
  { value: 'blacklisted', color: 'zinc' },
];
