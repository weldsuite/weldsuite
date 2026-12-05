import Link from '@/components/link';
import { ArrowLeft, Building2 } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { TableCell, TableRow } from '@weldsuite/ui/components/table';
import { PageBody, PageContent, PageHeading } from '@/components/shell/admin-shell';
import { CaseCard } from '@/components/outbound-mail/case-card';
import { LiveUnavailable } from '@/components/outbound-mail/live';
import { RiskScore, StateBadge } from '@/components/outbound-mail/parts';
import { PolicyForm } from '@/components/outbound-mail/policy-form';
import { RequestReviewButton } from '@/components/outbound-mail/review-button';
import { EmptyRow, Section, Stat, TableFrame, Th } from '@/components/warmup/parts';
import { formatDate } from '@/app/workspaces/workspace-presentation';
import { formatDateTime } from '@/lib/billing-format';
import type { OutboundInspect } from '@/lib/outbound-api';
import { adminCopy, fill, formatNumber } from '@/lib/i18n';
import {
  DEFAULT_POLICY,
  actorLabel,
  LIMIT_KEYS,
  denialLabel,
  describeRiskReason,
  eventKindLabel,
  eventValueLabel,
  guardModeLabel,
  limitFields,
  pickPolicySnapshot,
  riskTone,
  stateLabels,
  trustDisplay,
  trustLabels,
  type OutboundTrustLevel,
} from '@/lib/outbound-mail';
import type { OutboundPolicyDetail } from '@/lib/outbound-mail-data';
import { cn } from '@/lib/utils';
import type { OutboundWorkspacePageData } from './data';

const number = (n: number) => formatNumber(n);

function againstLimit(used: number, limit: number | null): string {
  return limit === null ? number(used) : fill(adminCopy().shared.againstLimit, { used: number(used), limit: number(limit) });
}

function over(used: number, limit: number | null): boolean {
  return limit !== null && used >= limit;
}

/** Usage, risk and shadow-mode denials as the ledger has them right now. */
function LiveView({ live }: Readonly<{ live: OutboundInspect }>) {
  const copy = adminCopy().outboundMail;
  const t = copy.workspace;
  const limitCopy = limitFields();
  const { usage } = live;
  const denials = Object.entries(live.shadowDenials7d)
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1]);
  const deliveries = usage.deliveries7d;

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label={t.guardMode} value={guardModeLabel(usage.mode)} />
        <Stat
          label={t.recipients24h}
          value={againstLimit(usage.workspace.day.used, usage.workspace.day.limit)}
          tone={over(usage.workspace.day.used, usage.workspace.day.limit) ? 'warning' : 'default'}
          hint={fill(t.thisHour, { count: number(usage.workspace.hour) })}
        />
        <Stat
          label={t.firstContact24h}
          value={againstLimit(usage.workspace.firstContactDay.used, usage.workspace.firstContactDay.limit)}
          tone={over(usage.workspace.firstContactDay.used, usage.workspace.firstContactDay.limit) ? 'warning' : 'default'}
          hint={usage.coldOutreachCapped ? t.templateCapped : t.noTemplateCapped}
        />
        <Stat
          label={t.thisMonth}
          value={againstLimit(usage.workspace.month.used, usage.workspace.month.limit)}
          hint={usage.workspace.month.limit === null ? t.noMonthlyCap : undefined}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-2">
          <h3 className="text-sm font-medium">
            {t.riskScore} <RiskScore score={live.riskScore} className="ml-1" />
          </h3>
          {live.riskReasons.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t.nothingAdds}</p>
          ) : (
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {live.riskReasons.map((reason) => (
                <li key={reason}>{describeRiskReason(reason)}</li>
              ))}
            </ul>
          )}
        </div>

        <div className="space-y-2">
          <h3 className="text-sm font-medium">{t.delivery7d}</h3>
          <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">{t.delivered}</dt>
            <dd className="tabular-nums">{number(deliveries.delivered)}</dd>
            <dt className="text-muted-foreground">{t.hardBounces}</dt>
            <dd className={cn('tabular-nums', deliveries.hardBounces > 0 && 'text-amber-600 dark:text-amber-400')}>
              {number(deliveries.hardBounces)}
            </dd>
            <dt className="text-muted-foreground">{t.softBounces}</dt>
            <dd className="tabular-nums">{number(deliveries.softBounces)}</dd>
            <dt className="text-muted-foreground">{t.complaints}</dt>
            <dd className={cn('tabular-nums', deliveries.complaints > 0 && 'font-medium text-destructive')}>
              {number(deliveries.complaints)}
            </dd>
            <dt className="text-muted-foreground">{t.rejected}</dt>
            <dd className="tabular-nums">{number(deliveries.rejected)}</dd>
          </dl>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-2">
          <h3 className="text-sm font-medium">{t.limitsInForce}</h3>
          <TableFrame
            head={
              <>
                <Th>{t.limit}</Th>
                <Th right>{t.recipients}</Th>
              </>
            }
          >
            {LIMIT_KEYS.map((key) => {
              const value = usage.limits[key];
              return (
                <TableRow key={key} className="h-9">
                  <TableCell className="py-1.5 text-sm">{limitCopy[key].label}</TableCell>
                  <TableCell className="py-1.5 text-right text-sm tabular-nums">{value === null ? copy.noCap : number(value)}</TableCell>
                </TableRow>
              );
            })}
          </TableFrame>
        </div>

        <div className="space-y-2">
          <h3 className="text-sm font-medium">{t.refused7d}</h3>
          <p className="text-xs text-muted-foreground">{usage.mode === 'shadow' ? t.shadowNote : t.shadowCounted}</p>
          <TableFrame
            head={
              <>
                <Th>{t.reason}</Th>
                <Th right>{t.sends}</Th>
              </>
            }
          >
            {denials.length === 0 && <EmptyRow colSpan={2}>{t.none}</EmptyRow>}
            {denials.map(([code, count]) => (
              <TableRow key={code} className="h-9">
                <TableCell className="py-1.5 text-sm" title={code}>
                  {denialLabel(code)}
                </TableCell>
                <TableCell className="py-1.5 text-right text-sm tabular-nums">{number(count)}</TableCell>
              </TableRow>
            ))}
          </TableFrame>
        </div>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-medium">{t.senders24h}</h3>
        <TableFrame
          head={
            <>
              <Th>{t.address}</Th>
              <Th right>{t.thisHourColumn}</Th>
              <Th right>{t.hours24}</Th>
            </>
          }
        >
          {usage.senders.length === 0 && <EmptyRow colSpan={3}>{t.noMail24h}</EmptyRow>}
          {usage.senders.map((sender) => (
            <TableRow key={sender.email} className="h-9">
              <TableCell className="py-1.5 text-sm">{sender.email}</TableCell>
              <TableCell
                className={cn('py-1.5 text-right text-sm tabular-nums', over(sender.hour.used, sender.hour.limit) && 'text-amber-600 dark:text-amber-400')}
              >
                {againstLimit(sender.hour.used, sender.hour.limit)}
              </TableCell>
              <TableCell
                className={cn('py-1.5 text-right text-sm tabular-nums', over(sender.day.used, sender.day.limit) && 'text-amber-600 dark:text-amber-400')}
              >
                {againstLimit(sender.day.used, sender.day.limit)}
              </TableCell>
            </TableRow>
          ))}
        </TableFrame>
      </div>
    </div>
  );
}

/** State, trust, stored risk and open cases, with who set the state and the reason the customer sees. */
function Summary({
  policy,
  trustLevel,
  computedTrust,
  openCases,
}: Readonly<{
  policy: OutboundPolicyDetail | null;
  /** The level the live ledger applies; null without live data. */
  trustLevel: OutboundTrustLevel | null;
  computedTrust: OutboundTrustLevel;
  openCases: number;
}>) {
  const t = adminCopy().outboundMail.workspace;
  const snapshot = policy ?? DEFAULT_POLICY;
  const trustSource = snapshot.trustOverride ? t.setByStaff : t.computedSource;
  const trustLabel = trustLevel
    ? fill(t.trustWithSource, { level: trustLabels()[trustLevel], source: trustSource })
    : trustDisplay(snapshot.trustOverride, computedTrust).label;
  const storedRisk = policy?.riskScore ?? 0;
  const setBy = actorLabel(policy?.stateSetBy);
  let stateSetLine = t.neverChanged;
  if (policy?.stateSetAt) {
    const date = formatDateTime(policy.stateSetAt);
    stateSetLine = setBy ? fill(t.stateSetBy, { date, actor: setBy }) : fill(t.stateSet, { date });
  }
  const tone = riskTone(storedRisk);

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label={t.state}
          value={stateLabels()[snapshot.state]}
          tone={snapshot.state === 'active' ? 'default' : 'warning'}
          hint={stateSetLine}
        />
        <Stat label={t.trustLevel} value={trustLabel} />
        <Stat
          label={t.storedRisk}
          value={String(storedRisk)}
          tone={tone === 'high' || tone === 'critical' ? 'warning' : 'default'}
          hint={policy?.riskUpdatedAt ? fill(t.savedAt, { date: formatDateTime(policy.riskUpdatedAt) }) : t.notScored}
        />
        <Stat label={t.openCases} value={number(openCases)} tone={openCases > 0 ? 'warning' : 'default'} />
      </div>

      {snapshot.state !== 'active' && (
        <p className="text-sm">
          <span className="text-muted-foreground">{t.reasonShown}</span>
          {snapshot.stateReason ? (
            <span className="italic">“{snapshot.stateReason}”</span>
          ) : (
            <span className="text-muted-foreground">{t.noReason}</span>
          )}
        </p>
      )}
    </>
  );
}

export function OutboundWorkspacePage({
  workspace,
  policy,
  live,
  cases,
  events,
  canReview,
  canWrite,
  mailApiConfigured,
}: Readonly<OutboundWorkspacePageData>) {
  const copy = adminCopy().outboundMail;
  const t = copy.workspace;
  const snapshot = pickPolicySnapshot(policy ?? DEFAULT_POLICY);
  // Without an override the live level is the computed one, with the ledger's bounce and complaint record.
  const computedTrust = !snapshot.trustOverride && live.kind === 'ok' ? live.data.usage.trustLevel : workspace.computedTrust;

  return (
    <PageContent>
      <PageBody className="space-y-8">
        <div>
          <Button variant="ghost" size="sm" asChild className="-ml-2 mb-2 text-muted-foreground">
            <Link href="/outbound-mail">
              <ArrowLeft className="h-4 w-4" />
              {t.back}
            </Link>
          </Button>

          <PageHeading
            title={workspace.name}
            description={
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-mono text-xs">{workspace.slug}</span>
                <span aria-hidden>·</span>
                <span className="text-xs">{workspace.planName ?? t.noPlan}</span>
                <span aria-hidden>·</span>
                <span className="text-xs">{fill(t.created, { date: formatDate(workspace.createdAt, false) })}</span>
                <span aria-hidden>·</span>
                <Link
                  href={`/workspaces/${workspace.id}`}
                  className="inline-flex items-center gap-1 text-xs underline-offset-2 hover:underline"
                >
                  <Building2 className="h-3.5 w-3.5" />
                  {t.workspacePage}
                </Link>
                {workspace.deleted && <span className="text-xs text-destructive">{t.deleted}</span>}
              </span>
            }
            actions={
              <>
                <StateBadge state={snapshot.state} />
                {canWrite && <RequestReviewButton workspaceId={workspace.id} disabled={!mailApiConfigured} />}
              </>
            }
          />
        </div>

        <Summary
          policy={policy}
          trustLevel={live.kind === 'ok' ? live.data.usage.trustLevel : null}
          computedTrust={workspace.computedTrust}
          openCases={cases.filter((row) => row.status === 'open').length}
        />

        <Section title={t.live} note={t.liveNote}>
          {live.kind === 'ok' ? <LiveView live={live.data} /> : <LiveUnavailable state={live} />}
        </Section>

        <Section
          title={t.policy}
          note={policy ? t.policyNote : t.noPolicyNote}
        >
          <PolicyForm
            // Remount when the stored policy changes (a save), not when the guard only refreshes the risk score.
            key={JSON.stringify(snapshot)}
            workspaceId={workspace.id}
            policy={snapshot}
            computedTrust={computedTrust}
            canWrite={canWrite}
          />
        </Section>

        <Section title={t.cases} note={cases.length > 0 ? t.newestFirst : undefined}>
          {cases.length === 0 ? (
            <p className="rounded-lg border py-8 text-center text-sm text-muted-foreground">{t.noCases}</p>
          ) : (
            <div className="space-y-3">
              {cases.map((row) => (
                <CaseCard key={row.id} row={row} canWrite={canReview} linkWorkspace={false} />
              ))}
            </div>
          )}
        </Section>

        <Section title={t.trail} note={t.trailNote}>
          <TableFrame
            head={
              <>
                <Th>{t.columns.when}</Th>
                <Th>{t.columns.change}</Th>
                <Th>{t.columns.from}</Th>
                <Th>{t.columns.to}</Th>
                <Th>{t.columns.reason}</Th>
                <Th>{t.columns.by}</Th>
              </>
            }
          >
            {events.length === 0 && <EmptyRow colSpan={6}>{t.nothingRecorded}</EmptyRow>}
            {events.map((event) => (
              <TableRow key={event.id} className="h-10 hover:bg-muted/50">
                <TableCell className="py-2 text-xs tabular-nums text-muted-foreground">{formatDateTime(event.createdAt)}</TableCell>
                <TableCell className="py-2 text-sm">{eventKindLabel(event.kind)}</TableCell>
                <TableCell className="py-2 text-xs">{eventValueLabel(event.kind, event.fromValue)}</TableCell>
                <TableCell className="py-2 text-xs">{eventValueLabel(event.kind, event.toValue)}</TableCell>
                <TableCell className="max-w-sm py-2 text-xs">{event.reason ?? '—'}</TableCell>
                <TableCell className="py-2 text-xs">{event.actor === 'system' ? copy.guard : event.actor}</TableCell>
              </TableRow>
            ))}
          </TableFrame>
        </Section>
      </PageBody>
    </PageContent>
  );
}
