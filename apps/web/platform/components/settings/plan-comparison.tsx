/**
 * The rows of the plan comparison table: what the server enforces per plan
 * (seats, credits, storage, API rate, SSO and the apps its row lists), so the table can never
 * promise something a plan doesn't have.
 */
import { Check, X } from 'lucide-react';
import { useI18n } from '@/lib/i18n/provider';
import { getLocale } from '@/lib/i18n';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { useAvailableApps } from '@/hooks/queries/use-settings-queries';
import type { Billing } from '@/lib/api/types/apps/billing.types';
import { formatStorageGb, planIncludesApp, planSeatCell } from './plan-features';

interface ComparisonRow {
  key: string;
  label: string;
  /** One cell per plan: a check or a cross, or the text itself. */
  cells: (string | boolean)[];
}

interface ComparisonSection {
  key: string;
  title: string;
  rows: ComparisonRow[];
}

/**
 * One row per app, the apps of every plan first, so the table reads as steps.
 * An app that is on request only is on no plan and stays out.
 */
export function appComparisonRows(
  plans: readonly Pick<Billing.BillingPlan, 'apps'>[],
  apps: readonly { code: string; name: string; requiresApproval?: boolean }[],
): ComparisonRow[] {
  const planCount = (row: ComparisonRow) => row.cells.filter(Boolean).length;
  return apps
    .filter((app) => !app.requiresApproval)
    .map((app) => ({ key: app.code, label: app.name, cells: plans.map((plan) => planIncludesApp(plan, app.code)) }))
    .sort((a, b) => planCount(b) - planCount(a));
}

function ComparisonValue({ value }: Readonly<{ value: string | boolean }>) {
  const { t } = useI18n();
  const copy = t.settings.billingComparison.values;
  if (value === true) return <Check role="img" aria-label={copy.included} className="mx-auto h-4 w-4 text-primary" />;
  if (value === false) return <X role="img" aria-label={copy.notIncluded} className="mx-auto h-4 w-4 text-muted-foreground/40" />;
  return <span className="text-muted-foreground">{value}</span>;
}

/** A row of numbers the plans state, or nothing when no plan states one. */
export function statedLimitRow(
  key: string,
  label: string,
  plans: readonly Billing.BillingPlan[],
  custom: string,
  read: (plan: Billing.BillingPlan) => number | null | undefined,
  format: (value: number) => string,
): ComparisonRow[] {
  if (!plans.some((plan) => read(plan) != null)) return [];
  const cell = (plan: Billing.BillingPlan) => {
    if (plan.requiresContact) return custom;
    const value = read(plan);
    return value == null ? '' : format(value);
  };
  return [{ key, label, cells: plans.map(cell) }];
}

export function PlanComparisonSections({ plans }: Readonly<{ plans: Billing.BillingPlan[] }>) {
  const { t } = useI18n();
  const { data: apps = [] } = useAvailableApps();
  const { values, sections: copy } = t.settings.billingComparison;
  const intl = getIntlLocale(getLocale());
  const number = new Intl.NumberFormat(intl);

  const sections: ComparisonSection[] = [
    {
      key: 'limits',
      title: copy.limits.title,
      rows: [
        { key: 'seatLimit', label: copy.limits.seatLimit, cells: plans.map((plan) => planSeatCell(plan, values)) },
        {
          key: 'credits',
          label: copy.limits.credits,
          cells: plans.map((plan) => {
            if (plan.requiresContact) return values.custom;
            return plan.includedCreditsPerSeat == null ? '' : number.format(plan.includedCreditsPerSeat);
          }),
        },
        ...statedLimitRow('storage', copy.limits.storage, plans, values.custom, (plan) => plan.fileStorageGbPerSeat, (gb) => formatStorageGb(gb, intl)),
        ...statedLimitRow('apiRate', copy.limits.apiRate, plans, values.custom, (plan) => plan.apiRequestsPerMinute, (rate) => number.format(rate)),
        { key: 'sso', label: copy.limits.sso, cells: plans.map((plan) => plan.sso === true) },
      ],
    },
    { key: 'apps', title: copy.apps.title, rows: appComparisonRows(plans, apps) },
  ];

  return sections
    .filter((section) => section.rows.length > 0)
    .map((section) => (
      <div key={section.key} className="mt-10">
        <h4 className="border-b border-border/50 pb-4 text-lg font-semibold">{section.title}</h4>
        {section.rows.map((row) => (
          <div
            key={row.key}
            className="grid gap-0 border-b border-border/50 py-4"
            style={{ gridTemplateColumns: `1fr repeat(${plans.length}, 1fr)` }}
          >
            <div className="flex items-center text-sm font-medium">{row.label}</div>
            {plans.map((plan, index) => (
              <div
                key={plan.id}
                className={`text-center text-sm ${
                  plan.highlighted ? 'bg-blue-50 dark:bg-blue-950/30 py-4 -my-4 flex items-center justify-center' : ''
                } ${index === plans.length - 1 ? 'pl-4 pr-0' : 'px-4'}`}
              >
                <ComparisonValue value={row.cells[index] ?? ''} />
              </div>
            ))}
          </div>
        ))}
      </div>
    ));
}
