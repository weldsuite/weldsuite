import { CalendarClock } from 'lucide-react';
import { normalizeAppCode } from '@weldsuite/permissions';
import { useCan, useCanAny } from '@weldsuite/permissions/react';
import type { SignEnvelopeSummary } from '@weldsuite/app-api-client/schemas/weldsign';
import { periodLabel } from '@/app/weldbooks/vat/return-periods';
import { RECORD_LIST_VISIBLE_ROWS, type RecordRow } from '@/components/home/app-cards';
import { useAccountingDueDates } from '@/hooks/queries/use-weldbooks-due-dates-queries';
import { useExpiringSignEnvelopes } from '@/hooks/queries/use-weldsign-queries';
import { useInstalledApps } from '@/hooks/use-installed-apps';
import type { DueDateItem, DueDates } from '@/lib/api/domains/weldbooks';
import { useI18n } from '@/lib/i18n/provider';
import { uiLocale } from '../common';
import { listWidget, money, shortDay } from '../list-widget';

/** How far ahead the widget looks. */
export const DATES_WINDOW_DAYS = 30;
/** From here a date is shown as close. */
const SOON_DAYS = 7;

/** A row and the calendar day it is sorted by. */
interface DatedRow {
  day: string;
  /** Invoices give way when the widget is full: there can be many, and a VAT return or an expiring request must stay in sight. */
  isInvoice: boolean;
  row: RecordRow;
}

/** The local calendar day (`YYYY-MM-DD`) of a moment. */
function localDay(when: string | number): string {
  const d = new Date(when);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function badge(day: string, isLate = false): RecordRow['status'] {
  const isSoon = day <= localDay(Date.now() + SOON_DAYS * 86_400_000);
  const soonTone = isSoon ? ('warning' as const) : ('neutral' as const);
  return { label: shortDay(day), tone: isLate ? 'danger' : soonTone };
}

/** The soonest `maxCount` rows by date, invoices only in the places the other dates leave. */
export function pickDates(rows: readonly DatedRow[], maxCount: number): DatedRow[] {
  const byDay = (a: DatedRow, b: DatedRow) => a.day.localeCompare(b.day);
  const others = rows.filter((r) => !r.isInvoice).sort(byDay).slice(0, maxCount);
  const invoices = rows.filter((r) => r.isInvoice).sort(byDay).slice(0, maxCount - others.length);
  return [...others, ...invoices].sort(byDay);
}

/** "Q4 2026" of a VAT return's period. */
function vatPeriod(item: DueDateItem): string {
  if (!item.periodType || !item.periodStart) return '';
  const [year, month] = item.periodStart.split('-').map(Number);
  const index = item.periodType === 'quarterly' ? Math.floor((month - 1) / 3) : month - 1;
  return periodLabel(item.periodType, { year, index }, uiLocale());
}

function useDateRows() {
  const { t, format } = useI18n();
  const cards = t.weldsuiteHome.cards;

  const overdueRow = (late: NonNullable<DueDates['overdueInvoices']>): DatedRow => ({
    day: late.oldestDueDate,
    isInvoice: false,
    row: {
      id: 'overdue-invoices',
      title: late.count === 1 ? cards.dates.overdueOne : format(cards.dates.overdueOther, { count: late.count }),
      subtitle: cards.dates.oldest,
      status: badge(late.oldestDueDate, true),
      meta: money(late.amount, late.currency),
      href: '/weldbooks/invoices?show=overdue',
    },
  });

  const booksRow = (item: DueDateItem): DatedRow => {
    const status = badge(item.dueDate, item.overdue);
    if (item.kind === 'invoice') {
      return {
        day: item.dueDate,
        isInvoice: true,
        row: {
          id: `invoice-${item.id}`,
          title: item.title || cards.untitled,
          subtitle: item.reference ? format(cards.dates.invoice, { number: item.reference }) : undefined,
          status,
          meta: money(item.amount, item.currency),
          href: `/weldbooks/invoices?stack=invoice:${item.id}`,
        },
      };
    }
    if (item.kind === 'tax') {
      return {
        day: item.dueDate,
        isInvoice: false,
        row: {
          id: `tax-${item.id}`,
          title: item.title || cards.untitled,
          subtitle: cards.dates.taxDeadline,
          status,
          href: '/weldbooks/tax-calendar',
        },
      };
    }
    if (item.kind === 'eu_kor_return') {
      return {
        day: item.dueDate,
        isInvoice: false,
        row: {
          id: `eu-kor-${item.periodStart}`,
          title: format(cards.dates.euKorReturn, { period: vatPeriod(item) }),
          subtitle: cards.dates.toSend,
          status,
          href: '/weldbooks/vat/eu-kor',
        },
      };
    }
    if (item.kind === 'oss_return') {
      return {
        day: item.dueDate,
        isInvoice: false,
        row: {
          id: `oss-${item.periodStart}`,
          title: format(cards.dates.ossReturn, { period: vatPeriod(item) }),
          subtitle: cards.dates.toFile,
          status,
          href: '/weldbooks/vat/oss',
        },
      };
    }
    return {
      day: item.dueDate,
      isInvoice: false,
      row: {
        id: `vat-${item.id ?? item.periodStart}`,
        title: format(cards.dates.vatReturn, { period: item.title || vatPeriod(item) }),
        subtitle: cards.dates.toFile,
        status,
        href: item.id ? `/weldbooks/vat?stack=vat_return:${item.id}` : '/weldbooks/vat',
      },
    };
  };

  const signRow = (envelope: SignEnvelopeSummary): DatedRow[] => {
    if (!envelope.expiresAt) return [];
    const day = localDay(envelope.expiresAt);
    const { signed, signers } = envelope.recipients;
    return [
      {
        day,
        isInvoice: false,
        row: {
          id: `sign-${envelope.id}`,
          title: envelope.title || cards.untitled,
          subtitle: format(cards.dates.signatureExpires, { signed, total: signers }),
          status: badge(day),
          href: `/weldsign/${envelope.id}`,
        },
      },
    ];
  };

  return { overdueRow, booksRow, signRow };
}

/**
 * The dates coming up in WeldBooks and WeldSign in one list, soonest first:
 * invoices due, VAT and OSS returns to file, US tax deadlines and requests out for
 * signature that are about to expire. Overdue invoices are one row. It asks
 * only the apps the workspace has and the member may read.
 */
export const weldsuiteDatesWidget = listWidget({
  id: 'weldsuite-dates',
  module: 'weldsuite',
  apps: ['weldbooks', 'weldsign'],
  icon: CalendarClock,
  emptyKind: 'dates',
  columns: (h) => ({ title: h.what, status: h.date, meta: h.amount }),
  useRows: (maxCount) => {
    const { overdueRow, booksRow, signRow } = useDateRows();
    const { data: installedApps, isLoading: isLoadingApps } = useInstalledApps();
    const has = (app: string) => (installedApps ?? []).some((a) => (normalizeAppCode(a.appCode) ?? a.appCode) === app);
    const canReadBooks = useCanAny(['invoices:read', 'reports:read', 'taxes:read']);
    const canReadSign = useCan('sign_envelopes:read');
    const books = useAccountingDueDates(DATES_WINDOW_DAYS, { enabled: canReadBooks && has('weldbooks') });
    const sign = useExpiringSignEnvelopes(DATES_WINDOW_DAYS, { enabled: canReadSign && has('weldsign') });

    const late = books.data?.overdueInvoices;
    const rows = pickDates(
      [
        ...(late ? [overdueRow(late)] : []),
        ...(books.data?.items ?? []).map(booksRow),
        ...(sign.data ?? []).flatMap(signRow),
      ],
      // A row the card has no room for would hide a VAT return behind invoices.
      Math.min(maxCount, RECORD_LIST_VISIBLE_ROWS),
    ).map((dated) => dated.row);
    return {
      rows,
      isLoading: isLoadingApps || books.isLoading || sign.isLoading,
      isError: books.isError || sign.isError,
    };
  },
});
