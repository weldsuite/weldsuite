/**
 * The usage meter at the foot of WeldPanel's sidebar, for people who manage
 * WeldPanel (`panel_projects:manage`): it shows from 80% of the month's events
 * or recordings allowance, turns amber over it and red while data is being
 * dropped or recording is paused. Always one line of text per meter; the full
 * numbers are on the usage page its label links to.
 */

import type { PanelUsageDto, PanelUsageMeter } from '@weldsuite/app-api-client/schemas/weldpanel-objects';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { UsageMeter, type UsageMeterTone } from '@weldsuite/ui/components/usage-meter';
import { useWeldPanelUsage } from '@/hooks/queries/use-weldpanel-queries';
import { isFeatureAvailable } from '@/lib/edition';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { cn } from '@/lib/utils';
import { formatCompact, formatNumber, formatPercent } from '../lib/format';
import { usageNotice, usageRatio, type UsageNotice } from '../lib/usage';

const USAGE_HREF = '/settings/apps/weldpanel?tab=usage';

type MeterKind = 'events' | 'recordings';

interface MeterRow {
  kind: MeterKind;
  meter: PanelUsageMeter;
  tone: UsageMeterTone;
  /** The line under the bar: a status while blocked, else the numbers. */
  blocked: boolean;
}

/** The meters the notice is about, most serious first. */
function rowsFor(notice: UsageNotice, usage: PanelUsageDto): MeterRow[] {
  if (notice.kind === 'events_blocked') return [{ kind: 'events', meter: usage.events, tone: 'danger', blocked: true }];
  if (notice.kind === 'replay_blocked') return [{ kind: 'recordings', meter: usage.recordings, tone: 'danger', blocked: true }];
  const kinds: MeterKind[] = notice.what === 'both' ? ['events', 'recordings'] : [notice.what];
  return kinds.map((kind) => ({ kind, meter: usage[kind], tone: 'warning', blocked: false }));
}

export function WeldPanelSidebarUsage() {
  const { t, language, format } = useI18n();
  const tc = t.weldpanel.observe.usageCard;
  const analytics = isFeatureAvailable('panel-analytics');
  const canManage = useCan('panel_projects:manage');
  const { data: usage } = useWeldPanelUsage(analytics && canManage);

  if (!analytics || !canManage || !usage) return null;
  const notice = usageNotice(usage);
  if (!notice) return null;

  // Big allowances (events run to millions) in short form, so the line stays one row.
  const count = (value: number, allowance: number) =>
    allowance >= 1_000_000 ? formatCompact(value, language) : formatNumber(value, language);

  function line(row: MeterRow): string {
    if (row.blocked) return row.kind === 'events' ? tc.eventsBlocked : tc.replayBlocked;
    const { used, allowance, creditsCharged } = row.meter;
    if (used > allowance) {
      const amount = count(used - allowance, allowance);
      return creditsCharged > 0
        ? format(tc.over, { amount, credits: formatNumber(creditsCharged, language) })
        : format(tc.overNoCharge, { amount });
    }
    return format(tc.thisMonth, { used: count(used, allowance), allowance: count(allowance, allowance) });
  }

  return (
    <div className="shrink-0 border-t px-3 py-3" data-testid="weldpanel-usage">
      <div className="rounded-lg border bg-card p-3">
        {rowsFor(notice, usage).map((row, index) => {
          const label = row.kind === 'events' ? tc.events : tc.recordings;
          const text = line(row);
          return (
            <div key={row.kind} className={cn(index > 0 && 'mt-3')}>
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <Link href={USAGE_HREF} className="font-medium hover:underline">
                  {label}
                </Link>
                <span
                  className={cn(
                    'font-medium tabular-nums',
                    row.tone === 'danger' ? 'text-destructive' : 'text-amber-600 dark:text-amber-400',
                  )}
                >
                  {formatPercent(usageRatio(row.meter), language, 0)}
                </span>
              </div>
              <UsageMeter
                value={row.meter.used}
                max={row.meter.allowance}
                tone={row.tone}
                aria-label={label}
                aria-valuetext={text}
                className="mt-2"
              />
              <p
                className={cn('mt-2 truncate text-xs', row.blocked ? 'text-destructive' : 'text-muted-foreground')}
                title={text}
              >
                {text}
              </p>
            </div>
          );
        })}
        <div className="mt-3 flex gap-2">
          <Button asChild size="sm" className="h-7 min-w-0 flex-1 text-xs">
            <Link href="/settings/billing">{tc.topUp}</Link>
          </Button>
          <Button asChild variant="outline" size="sm" className="h-7 min-w-0 flex-1 text-xs">
            <Link href="/settings/plans">{tc.upgrade}</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
