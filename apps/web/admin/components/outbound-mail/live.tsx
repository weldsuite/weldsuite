import { TriangleAlert } from 'lucide-react';
import { Card, CardContent } from '@weldsuite/ui/components/card';
import { Stat } from '@/components/warmup/parts';
import { formatDateTime } from '@/lib/billing-format';
import type { LiveState } from '@/lib/outbound-api';
import { formatAgainstQuota, quotaShare, type PlatformStatus } from '@/lib/outbound-mail';
import type { OutboundEventRow } from '@/lib/outbound-mail-data';
import { adminCopy, fill, formatNumber } from '@/lib/i18n';

/** Why a live panel is empty: the server's outbound API is not wired up, or it did not answer. */
export function LiveUnavailable({ state }: Readonly<{ state: Exclude<LiveState<unknown>, { kind: 'ok' }> }>) {
  const t = adminCopy().outboundMail.live;
  return (
    <p className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
      {state.kind === 'not_configured' ? t.notConfigured : fill(t.unavailable, { message: state.message })}
    </p>
  );
}

/**
 * The platform breaker: customer mail shares one Cloudflare account, and at 70%
 * of its daily quota first-contact mail from new and standard workspaces stops
 * until midnight UTC.
 */
export function PlatformStatusCard({
  state,
  events,
}: Readonly<{ state: LiveState<PlatformStatus>; events: OutboundEventRow[] }>) {
  const t = adminCopy().outboundMail.live;
  const last = events[0];
  return (
    <div className="space-y-3">
      {state.kind === 'ok' ? (
        <>
          {state.data.tripped && (
            <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
              <p>
                <strong>{t.trippedTitle}</strong> {t.trippedText}
                {state.data.reason ? ` ${state.data.reason}` : ''}
              </p>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-3">
            <Stat
              label={t.breaker}
              value={state.data.tripped ? t.tripped : t.notTripped}
              tone={state.data.tripped ? 'warning' : 'default'}
              hint={state.data.reason ?? t.tripsAt}
            />
            <Stat
              label={t.recipientsToday}
              value={formatNumber(state.data.recipients)}
              tone={(quotaShare(state.data.recipients, state.data.quota) ?? 0) >= 0.7 ? 'warning' : 'default'}
              hint={state.data.quota === null ? t.noQuota : formatAgainstQuota(state.data.recipients, state.data.quota)}
            />
            <Stat
              label={t.dailyQuota}
              value={state.data.quota === null ? '—' : formatNumber(state.data.quota)}
              hint={t.dailyQuotaHint}
            />
          </div>
        </>
      ) : (
        <LiveUnavailable state={state} />
      )}
      {last && (
        <Card className="py-3">
          <CardContent className="px-4 text-xs text-muted-foreground">
            {fill(t.lastTripped, { date: formatDateTime(last.createdAt) })}
            {last.reason ? `: ${last.reason}` : ''}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
