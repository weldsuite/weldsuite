/**
 * The top of the dashboard, laid out like Stripe's "Today" without its
 * heading (the section keeps the name for assistive tech): a metric picker with this
 * year's running total and last year's figure above the chart, then the
 * balances you act on (cash, receivables, payables, documents), each title
 * linking to its list: the receivables and payables tiles open the open
 * invoices and bills, and the overdue figure opens the overdue invoices.
 */

import { useMemo, useState } from 'react';
import { ComparisonChart } from '@weldsuite/ui/components/comparison-chart';
import { FigureRow } from '@weldsuite/ui/components/figure-row';
import { MetricPicker } from '@weldsuite/ui/components/metric-picker';
import type { Dashboard } from '@/lib/api/domains/weldbooks';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { dashboardTrend, yearToDateSeries, type Metric } from './dashboard-series';
import { useChartFormat } from './use-chart-format';

export function TodaySection({ dashboard }: Readonly<{ dashboard: Dashboard }>) {
  const { t } = useI18n();
  const tc = t.accounting.dashboard.charts;
  const format = useChartFormat();
  const [metric, setMetric] = useState<Metric>('revenue');

  const months = useMemo(() => dashboardTrend(dashboard), [dashboard]);
  // An older API only returns revenue: expenses and profit are then unknown.
  const hasTrend = months.every((m) => m.expenses !== null);
  const activeMetric: Metric = hasTrend ? metric : 'revenue';
  const ytd = useMemo(() => yearToDateSeries(months, activeMetric), [months, activeMetric]);
  // Nothing booked reads as 0, like the line.
  const total = ytd.total ?? 0;
  const lastYearTotal = ytd.compareTotal ?? 0;

  const metricLabels: Record<Metric, string> = {
    revenue: tc.revenue,
    expenses: tc.expenses,
    profit: tc.netProfit,
  };
  const metrics: Metric[] = hasTrend ? ['revenue', 'expenses', 'profit'] : ['revenue'];
  const through = ytd.throughMonth;
  // "Jan – Oct 2026": January of `year` up to this year's current month.
  const span = (year: number) => {
    if (!through) return '';
    const january = String(year) + '-01';
    const current = String(year) + through.slice(4);
    return `${format.monthShort(january)} – ${format.monthYear(current)}`;
  };

  return (
    <section aria-label={tc.today} className="min-w-0 space-y-14">
      <div className="space-y-6">
        <FigureRow
          columns="auto"
          items={[
            {
              key: 'current',
              label: (
                <MetricPicker
                  options={metrics.map((m) => ({ value: m, label: metricLabels[m] }))}
                  value={activeMetric}
                  onValueChange={setMetric}
                />
              ),
              value: format.formatMoney(total),
              note: span(ytd.year),
              tone: total < 0 ? 'destructive' : undefined,
            },
            {
              key: 'lastYear',
              label: tc.lastYear,
              value: format.formatMoney(lastYearTotal),
              note: span(ytd.year - 1),
              tone: 'muted',
            },
          ]}
        />

        <ComparisonChart
          variant="hero"
          points={ytd.points}
          label={metricLabels[activeMetric]}
          compareLabel={tc.lastYear}
          formatTick={format.monthShort}
          formatAxisValue={format.compactMoney}
          formatValue={format.formatMoney}
          formatPeriod={format.monthLong}
          className="aspect-auto h-[200px] w-full"
        />
      </div>

      <Balances dashboard={dashboard} />
    </section>
  );
}

const plural = (forms: { one: string; other: string }, count: number) =>
  count === 1 ? forms.one : forms.other.replace('{count}', String(count));

/** Stripe's "EUR balance / EUR payouts" row: a title that links to the list, the figure, one muted line. */
function Balances({ dashboard }: Readonly<{ dashboard: Dashboard }>) {
  const { t } = useI18n();
  const tc = t.accounting.dashboard.charts;
  const { formatMoney } = useChartFormat();

  const base = dashboard.currency;
  const accounts = dashboard.bankAccounts ?? [];
  // The ledger balance of the money accounts, when the API has it; else the sum of the bank accounts (older API).
  const cash =
    dashboard.cashBalance === undefined
      ? accounts
          .filter((a) => !a.currency || !base || a.currency === base)
          .reduce((sum, a) => sum + Number(a.currentBalance ?? 0), 0)
      : Number(dashboard.cashBalance);
  const receivables = dashboard.receivables;
  const payables = dashboard.payables;
  const overdue = Number(receivables?.overdue ?? 0);

  const items: Array<{
    key: string;
    label: string;
    value: string;
    sub: string;
    /** The list the tile opens, already filtered (`?show=`). */
    href: string;
    /** Where the muted line leads when it is a link of its own (the overdue figure). */
    subHref?: string;
    warn?: boolean;
  }> = [
    {
      key: 'cash',
      label: tc.cashBalance,
      value: formatMoney(cash),
      sub: plural(tc.accounts, accounts.length),
      href: '/weldbooks/banking',
    },
    {
      key: 'receivables',
      label: tc.toReceive,
      value: formatMoney(Number(receivables?.outstanding ?? 0)),
      sub:
        overdue > 0
          ? tc.overdueAmount.replace('{amount}', formatMoney(overdue))
          : plural(tc.invoiceCount, receivables?.outstandingCount ?? 0),
      href: '/weldbooks/invoices?show=open',
      subHref: overdue > 0 ? '/weldbooks/invoices?show=overdue' : undefined,
      warn: overdue > 0,
    },
    {
      key: 'payables',
      label: tc.toPay,
      value: formatMoney(Number(payables?.outstanding ?? 0)),
      sub: plural(tc.billCount, payables?.outstandingCount ?? 0),
      href: '/weldbooks/bills?show=open',
    },
    {
      key: 'documents',
      label: tc.documents,
      value: String(dashboard.pendingDocuments ?? 0),
      sub: tc.documentsWaiting,
      href: '/weldbooks/documents',
    },
  ];

  return (
    <FigureRow
      items={items.map((item) => ({
        key: item.key,
        label: <Link href={item.href}>{item.label}</Link>,
        value: item.value,
        note: item.subHref ? <Link href={item.subHref}>{item.sub}</Link> : item.sub,
        warn: item.warn,
      }))}
    />
  );
}
