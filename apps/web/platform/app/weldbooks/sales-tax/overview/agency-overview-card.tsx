import { Link } from '@tanstack/react-router';
import { CalendarClock, Loader2 } from 'lucide-react';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent } from '@weldsuite/ui/components/card';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import type { AgencyOverview } from '@/lib/api/domains/weldbooks-sales-tax-center';
import { PeriodStateBadge, ReturnStatusBadge } from '../shared/badges';
import { dueCountdown, dueTone, fill, type DueTone } from '../shared/text';

/** What the card's button does for the agency's next period. */
export type NextPeriodAction = 'continue' | 'open' | 'upcoming' | 'none';

export function nextPeriodAction(next: AgencyOverview['nextPeriod']): NextPeriodAction {
  if (!next) return 'none';
  if (next.returnId) return 'continue';
  return next.state === 'upcoming' ? 'upcoming' : 'open';
}

/** The due line's colour: plain once the return is filed or paid, louder as the due date nears. */
function dueLineClass(returnDone: boolean, tone: DueTone): string {
  if (returnDone) return 'text-foreground';
  if (tone === 'overdue') return 'font-medium text-destructive';
  if (tone === 'soon') return 'font-medium text-amber-600 dark:text-amber-400';
  return 'text-foreground';
}

/** The agency's state code, name, filing frequency and basis, and how many periods are overdue. */
function AgencyHeading({ agency }: Readonly<{ agency: AgencyOverview }>) {
  const { t, plural } = useI18n();
  const tc = t.weldbooksUs.salesTax.center;
  const frequencies = tc.frequencies as Record<string, string>;
  const bases = tc.bases as Record<string, string>;

  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <span
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-sm font-semibold text-primary"
          aria-hidden="true"
        >
          {agency.stateCode}
        </span>
        <div className="min-w-0">
          <p className="truncate font-medium">{agency.agencyName}</p>
          <p className="text-xs text-muted-foreground">
            {frequencies[agency.filingFrequency] ?? agency.filingFrequency}
            {' · '}
            {fill(tc.basisLabel, { basis: bases[agency.reportingBasis] ?? agency.reportingBasis })}
          </p>
        </div>
      </div>
      {agency.overduePeriods > 0 ? (
        <Badge variant="destructive">
          {plural(agency.overduePeriods, tc.overview.overdueBadge)}
        </Badge>
      ) : null}
    </div>
  );
}

/** The next period's dates, state and due date, or a hint that there is none. */
function NextPeriodColumn({ next, returnDone }: Readonly<{ next: AgencyOverview['nextPeriod']; returnDone: boolean }>) {
  const { t, plural } = useI18n();
  const tc = t.weldbooksUs.salesTax.center;
  const to = tc.overview;
  const { formatDate } = useWeldbooksFormat();

  if (!next) {
    return (
      <>
        <p className="text-sm font-medium">{to.noPeriod}</p>
        <p className="text-xs text-muted-foreground">{to.noPeriodHint}</p>
      </>
    );
  }

  return (
    <>
      <p className="text-sm font-medium tabular-nums">
        {fill(to.periodRange, { start: formatDate(next.periodStart), end: formatDate(next.periodEnd) })}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <PeriodStateBadge state={next.state} />
        {next.returnStatus ? <ReturnStatusBadge status={next.returnStatus} /> : null}
      </div>
      <p className={cn('flex items-center gap-1 text-sm tabular-nums', dueLineClass(returnDone, dueTone(next.daysUntilDue)))}>
        <CalendarClock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{fill(tc.due.dueOn, { date: formatDate(next.dueDate) })}</span>
        {returnDone ? null : <span>· {dueCountdown(tc.due, next.daysUntilDue, plural)}</span>}
      </p>
    </>
  );
}

/** The tax the next period's ledger rows add up to so far. */
function EstimateColumn({ next }: Readonly<{ next: AgencyOverview['nextPeriod'] }>) {
  const { t } = useI18n();
  const to = t.weldbooksUs.salesTax.center.overview;
  const { formatMoney } = useWeldbooksFormat();

  if (!next) return <p className="text-sm text-muted-foreground">—</p>;

  return (
    <>
      <p className="text-lg font-semibold tabular-nums">{formatMoney(next.estimatedTaxDue)}</p>
      <p className="text-xs text-muted-foreground tabular-nums">
        {fill(to.estimatedBreakdown, {
          sales: formatMoney(next.estimatedSalesTax),
          use: formatMoney(next.estimatedUseTax),
        })}
      </p>
    </>
  );
}

/** The return filed last, linked, with when it was filed and what it came to. */
function LastFiledColumn({ lastFiled }: Readonly<{ lastFiled: AgencyOverview['lastFiled'] }>) {
  const { t } = useI18n();
  const to = t.weldbooksUs.salesTax.center.overview;
  const { formatMoney, formatDate } = useWeldbooksFormat();

  if (!lastFiled) return <p className="text-sm text-muted-foreground">{to.nothingFiled}</p>;

  return (
    <>
      <p className="text-sm font-medium">
        <Link
          to="/weldbooks/sales-tax/returns/$id"
          params={{ id: lastFiled.returnId }}
          className="text-primary hover:underline"
        >
          {fill(to.periodEnding, { date: formatDate(lastFiled.periodEnd) })}
        </Link>
      </p>
      <p className="text-xs tabular-nums">
        {fill(to.filedOn, { date: formatDate(lastFiled.filedAt) })}
        {' · '}
        {formatMoney(lastFiled.totalDue)}
      </p>
    </>
  );
}

interface NextPeriodButtonProps {
  agency: AgencyOverview;
  canCreate: boolean;
  opening: boolean;
  returnDone: boolean;
  onOpenReturn: (agency: AgencyOverview) => void;
}

/** Continue or view the next period's return, open one, or say when the period starts. */
function NextPeriodButton({ agency, canCreate, opening, returnDone, onOpenReturn }: Readonly<NextPeriodButtonProps>) {
  const { t } = useI18n();
  const to = t.weldbooksUs.salesTax.center.overview;
  const { formatDate } = useWeldbooksFormat();
  const next = agency.nextPeriod;
  const action = nextPeriodAction(next);

  if (action === 'continue' && next?.returnId) {
    return (
      <Button asChild size="sm" variant={returnDone ? 'outline' : 'default'}>
        <Link to="/weldbooks/sales-tax/returns/$id" params={{ id: next.returnId }}>
          {returnDone ? to.viewReturn : to.continueReturn}
        </Link>
      </Button>
    );
  }
  if (action === 'open' && canCreate) {
    return (
      <Button size="sm" onClick={() => onOpenReturn(agency)} disabled={opening}>
        {opening ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
        {opening ? to.opening : to.openReturn}
      </Button>
    );
  }
  if (action === 'upcoming' && next) {
    return <p className="text-xs tabular-nums">{fill(to.startsOn, { date: formatDate(next.periodStart) })}</p>;
  }
  return null;
}

interface AgencyOverviewCardProps {
  agency: AgencyOverview;
  canCreate: boolean;
  /** The agency whose return is being opened right now. */
  openingAgencyId: string | null;
  onOpenReturn: (agency: AgencyOverview) => void;
}

/** One agency: its next period with the due date and estimate, what is overdue and what was filed last. */
export function AgencyOverviewCard({ agency, canCreate, openingAgencyId, onOpenReturn }: Readonly<AgencyOverviewCardProps>) {
  const { t } = useI18n();
  const to = t.weldbooksUs.salesTax.center.overview;
  const next = agency.nextPeriod;
  const returnDone = next?.returnStatus === 'filed' || next?.returnStatus === 'paid';

  return (
    <Card data-testid={`agency-card-${agency.stateCode}`}>
      <CardContent className="space-y-4 p-4 sm:p-5">
        <AgencyHeading agency={agency} />

        <div className="grid gap-4 md:grid-cols-[1.4fr_1fr_1fr_auto] md:items-start">
          <div className="space-y-1">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{to.nextPeriod}</p>
            <NextPeriodColumn next={next} returnDone={returnDone} />
          </div>

          <div className="space-y-1">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{to.estimatedTax}</p>
            <EstimateColumn next={next} />
          </div>

          <div className="space-y-1">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{to.lastFiled}</p>
            <LastFiledColumn lastFiled={agency.lastFiled} />
          </div>

          <div className="flex md:justify-end">
            <NextPeriodButton
              agency={agency}
              canCreate={canCreate}
              opening={openingAgencyId === agency.agencyId}
              returnDone={returnDone}
              onOpenReturn={onOpenReturn}
            />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
