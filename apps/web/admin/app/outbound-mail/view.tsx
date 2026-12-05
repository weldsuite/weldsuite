import Link from '@/components/link';
import { MailWarning } from 'lucide-react';
import { TableCell, TableRow } from '@weldsuite/ui/components/table';
import { PageBody, PageContent, PageHeading } from '@/components/shell/admin-shell';
import { CaseCard } from '@/components/outbound-mail/case-card';
import { PlatformStatusCard } from '@/components/outbound-mail/live';
import { FilterTabs, RiskScore, StateBadge, TrustText } from '@/components/outbound-mail/parts';
import { EmptyRow, Section, TableFrame, Th } from '@/components/warmup/parts';
import { formatDate } from '@/app/workspaces/workspace-presentation';
import { formatDateTime } from '@/lib/billing-format';
import { adminCopy, fill, formatNumber } from '@/lib/i18n';
import {
  OUTBOUND_CASE_SEVERITIES,
  OUTBOUND_CASE_STATUSES,
  OUTBOUND_CASE_TRIGGERS,
  OUTBOUND_STATES,
  actorLabel,
  caseStatusLabels,
  outboundHref,
  severityLabels,
  stateLabels,
  triggerLabels,
} from '@/lib/outbound-mail';
import type { OutboundMailPageData } from './data';

export function OutboundMailPage({
  filters,
  canWrite,
  platform,
  platformEvents,
  workspaces,
  stateCounts,
  cases,
  caseCounts,
  linked,
  workspaceTableLimit,
  caseListLimit,
}: Readonly<OutboundMailPageData>) {
  const copy = adminCopy().outboundMail;
  const t = copy.list;
  const stateNames = stateLabels();
  const stateTotal = OUTBOUND_STATES.reduce((sum, state) => sum + stateCounts[state], 0);
  const caseTotal = OUTBOUND_CASE_STATUSES.reduce((sum, status) => sum + caseCounts[status], 0);
  // The linked case shows on its own at the top; don't repeat it in the list.
  const listed = linked ? cases.filter((row) => row.id !== linked.id) : cases;

  return (
    <PageContent>
      <PageBody className="space-y-8">
        <PageHeading
          title={
            <span className="flex items-center gap-2">
              <MailWarning className="h-6 w-6 text-primary" />
              {copy.title}
            </span>
          }
          description={copy.description}
        />

        {filters.caseId && (
          <Section title={t.linkedCase} note={t.linkedCaseNote}>
            {linked ? (
              <CaseCard row={linked} canWrite={canWrite} highlighted />
            ) : (
              <p className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
                {fill(t.caseNotFound, { id: filters.caseId })}
              </p>
            )}
          </Section>
        )}

        <Section title={t.platform} note={t.platformNote}>
          <PlatformStatusCard state={platform} events={platformEvents} />
        </Section>

        <Section
          title={t.workspacesByRisk}
          note={
            workspaces.total > workspaces.rows.length
              ? fill(t.showingRiskiest, { limit: workspaceTableLimit, total: formatNumber(workspaces.total) })
              : t.workspacesNote
          }
        >
          <FilterTabs
            label={t.state}
            selected={filters.state}
            tabs={[
              { key: 'all', label: t.all, count: stateTotal, href: outboundHref(filters, { state: 'all', caseId: null }) },
              ...OUTBOUND_STATES.map((state) => ({
                key: state,
                label: stateNames[state],
                count: stateCounts[state],
                href: outboundHref(filters, { state, caseId: null }),
              })),
            ]}
          />
          <TableFrame
            head={
              <>
                <Th>{t.columns.workspace}</Th>
                <Th>{t.columns.plan}</Th>
                <Th>{t.columns.created}</Th>
                <Th>{t.columns.trust}</Th>
                <Th>{t.columns.state}</Th>
                <Th right>{t.columns.risk}</Th>
                <Th>{t.columns.updated}</Th>
                <Th right>{t.columns.openCases}</Th>
              </>
            }
          >
            {workspaces.rows.length === 0 && (
              <EmptyRow colSpan={8}>
                {filters.state === 'all'
                  ? t.noPolicy
                  : fill(t.noneInState, { state: stateNames[filters.state].toLowerCase() })}
              </EmptyRow>
            )}
            {workspaces.rows.map((row) => (
              <TableRow key={row.workspaceId} className="h-12 hover:bg-muted/50">
                <TableCell className="py-2">
                  <Link href={`/outbound-mail/${row.workspaceId}`} className="block min-w-0">
                    <span className="block truncate text-sm font-medium underline-offset-2 hover:underline">
                      {row.name ?? row.workspaceId}
                    </span>
                    <span className="block truncate font-mono text-xs text-muted-foreground">
                      {row.deleted ? t.deleted : row.slug}
                    </span>
                  </Link>
                </TableCell>
                <TableCell className="py-2 text-xs">{row.planName ?? t.noPlan}</TableCell>
                <TableCell className="py-2 text-xs tabular-nums text-muted-foreground">
                  {row.createdAt ? formatDate(row.createdAt, false) : '—'}
                </TableCell>
                <TableCell className="py-2">
                  <TrustText trust={row.trust} />
                </TableCell>
                <TableCell className="py-2">
                  <span className="flex flex-col items-start gap-0.5">
                    <StateBadge state={row.state} />
                    {row.state !== 'active' && row.stateSetBy && (
                      <span className="text-[11px] text-muted-foreground">
                        {fill(t.by, { actor: actorLabel(row.stateSetBy) ?? '' })}
                      </span>
                    )}
                  </span>
                </TableCell>
                <TableCell className="py-2 text-right">
                  <RiskScore score={row.riskScore} />
                </TableCell>
                <TableCell className="py-2 text-xs tabular-nums text-muted-foreground">
                  {formatDateTime(row.riskUpdatedAt ?? row.updatedAt)}
                </TableCell>
                <TableCell className="py-2 text-right tabular-nums">
                  {row.openCases > 0 ? (
                    <span className="font-medium text-amber-600 dark:text-amber-400">{row.openCases}</span>
                  ) : (
                    <span className="text-muted-foreground">0</span>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableFrame>
        </Section>

        <Section
          title={t.cases}
          note={listed.length >= caseListLimit ? fill(t.showingNewest, { limit: caseListLimit }) : t.casesNote}
        >
          <div className="space-y-2">
            <FilterTabs
              label={t.status}
              selected={filters.status}
              tabs={[
                ...OUTBOUND_CASE_STATUSES.map((status) => ({
                  key: status,
                  label: caseStatusLabels()[status],
                  count: caseCounts[status],
                  href: outboundHref(filters, { status, caseId: null }),
                })),
                { key: 'all', label: t.all, count: caseTotal, href: outboundHref(filters, { status: 'all', caseId: null }) },
              ]}
            />
            <FilterTabs
              label={t.severity}
              selected={filters.severity}
              tabs={[
                { key: 'all', label: t.all, href: outboundHref(filters, { severity: 'all', caseId: null }) },
                ...OUTBOUND_CASE_SEVERITIES.map((severity) => ({
                  key: severity,
                  label: severityLabels()[severity],
                  href: outboundHref(filters, { severity, caseId: null }),
                })),
              ]}
            />
            <FilterTabs
              label={t.trigger}
              selected={filters.trigger}
              tabs={[
                { key: 'all', label: t.all, href: outboundHref(filters, { trigger: 'all', caseId: null }) },
                ...OUTBOUND_CASE_TRIGGERS.map((trigger) => ({
                  key: trigger,
                  label: triggerLabels()[trigger],
                  href: outboundHref(filters, { trigger, caseId: null }),
                })),
              ]}
            />
          </div>

          {listed.length === 0 ? (
            <p className="rounded-lg border py-10 text-center text-sm text-muted-foreground">
              {filters.status === 'open' && filters.trigger === 'all' && filters.severity === 'all'
                ? t.noOpenCases
                : t.noCasesMatch}
            </p>
          ) : (
            <div className="space-y-3">
              {listed.map((row) => (
                <CaseCard key={row.id} row={row} canWrite={canWrite} />
              ))}
            </div>
          )}
        </Section>
      </PageBody>
    </PageContent>
  );
}
