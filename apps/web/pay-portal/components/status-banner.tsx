import { cn } from '@weldsuite/ui/lib/utils'
import type { PublicDocument } from '@/lib/contract'
import type { BannerKind } from '@/lib/document-state'
import { formatDate, formatMoney } from '@/lib/format'
import { fill, type Dictionary, type Locale } from '@/lib/i18n'

const TONE: Record<BannerKind, string> = {
  paid: 'border-emerald-600/40 bg-emerald-50 text-emerald-950 dark:bg-emerald-950/30 dark:text-emerald-100',
  accepted: 'border-emerald-600/40 bg-emerald-50 text-emerald-950 dark:bg-emerald-950/30 dark:text-emerald-100',
  partially_paid: 'border-amber-600/40 bg-amber-50 text-amber-950 dark:bg-amber-950/30 dark:text-amber-100',
  pending: 'border-amber-600/40 bg-amber-50 text-amber-950 dark:bg-amber-950/30 dark:text-amber-100',
  overdue: 'border-red-600/40 bg-red-50 text-red-950 dark:bg-red-950/30 dark:text-red-100',
  cancelled: 'border-border bg-muted text-foreground',
  declined: 'border-border bg-muted text-foreground',
  expired: 'border-border bg-muted text-foreground',
}

/** The words of a banner, in the document's language. */
export function bannerText(t: Dictionary, kind: BannerKind, document: PublicDocument, locale: Locale): { title: string; body: string } {
  switch (kind) {
    case 'paid':
      return t.status.paid
    case 'partially_paid':
      return {
        title: t.status.partiallyPaid.title,
        body: fill(t.status.partiallyPaid.body, { balance: formatMoney(document.totals.balanceDue, document.currency, locale) }),
      }
    case 'overdue':
      return { title: t.status.overdue.title, body: fill(t.status.overdue.body, { date: document.dueDate ? formatDate(document.dueDate, locale) : '' }) }
    case 'cancelled':
      return t.status.cancelled
    case 'pending':
      return t.status.pending
    case 'accepted':
      return t.status.accepted
    case 'declined':
      return t.status.declined
    case 'expired':
      return {
        title: t.status.expired.title,
        body: document.validUntil ? fill(t.status.expired.body, { date: formatDate(document.validUntil, locale) }) : t.status.expired.bodyWithoutDate,
      }
  }
}

export function StatusBanner({ kind, title, body }: { kind: BannerKind; title: string; body: string }) {
  return (
    <div role="status" data-banner={kind} className={cn('grid gap-0.5 rounded-lg border px-4 py-3', TONE[kind])}>
      <p className="font-semibold">{title}</p>
      <p className="text-sm">{body}</p>
    </div>
  )
}
