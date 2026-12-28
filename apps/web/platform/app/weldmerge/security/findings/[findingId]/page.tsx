import { useState } from 'react';
import { ExternalLink, Loader2, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { FieldGrid, type FieldGridField } from '@weldsuite/ui/components/field-grid';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { MergeFindingSkeleton } from '@/app/weldmerge/skeletons';
import { DetailHeader, DetailPage } from '@weldsuite/ui/components/page-layout';
import { SectionCard } from '@weldsuite/ui/components/section-card';
import type { MergeFindingDetail } from '@weldsuite/app-api-client/schemas/weldmerge-security';
import {
  useCreateMergeFindingIssue,
  useMergeFinding,
  useUpdateMergeFinding,
} from '@/hooks/queries/use-merge-security-queries';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { RecordLoadError } from '@/components/shared/record-load-error';
import { formatMediumDate } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';
import { Link, useParams, useRouter } from '@/lib/router';
import { LinkIssuePopover } from '../../../components/link-issue-popover';
import { fill } from '../../../lib/format';
import { DismissDialog, type DismissValues } from '../../components/dismiss-dialog';
import { ExplainPanel } from '../../components/explain-panel';
import { FindingStatusBadge, KnownExploitedBadge, MergeSeverityBadge } from '../../components/security-badges';
import { SecurityGate } from '../../components/security-gate';
import { FINDINGS_PATH, SECURITY_PATH, findingSubject, formatLocation, percent, safeHref } from '../../lib/security';

/** One finding: the advisory or rule, where it is, its history, triage, issue and AI help. */
export default function WeldMergeFindingPage() {
  return (
    <SecurityGate>
      <FindingDetailView />
    </SecurityGate>
  );
}

function FindingDetailView() {
  const { t } = useI18n();
  const tm = t.weldmerge;
  const td = tm.security.detail;
  const router = useRouter();
  const { findingId } = useParams() as { findingId: string };
  const query = useMergeFinding(findingId);
  useBreadcrumbs([
    { label: tm.breadcrumb.home, href: '/weldmerge' },
    { label: tm.security.title, href: SECURITY_PATH },
    { label: tm.security.findings.title, href: FINDINGS_PATH },
    ...(query.data ? [{ label: query.data.title }] : []),
  ]);

  if (query.isLoading) return <MergeFindingSkeleton />;
  if (query.isError || !query.data) {
    return <RecordLoadError error={query.error} notFound={td.notFound} backHref={FINDINGS_PATH} backLabel={td.back} onRetry={() => void query.refetch()} />;
  }
  const finding = query.data;

  return (
    <DetailPage>
      <DetailHeader
        onBack={() => router.push(FINDINGS_PATH)}
        backLabel={td.back}
        title={finding.title}
        badges={
          <>
            <MergeSeverityBadge severity={finding.severity} />
            <FindingStatusBadge status={finding.status} />
            {finding.knownExploited && <KnownExploitedBadge />}
          </>
        }
        subtitle={[finding.repository.fullName, findingSubject(finding)].filter(Boolean).join(' · ')}
        actions={<Actions finding={finding} />}
      />

      {finding.kind === 'secret' && finding.status === 'open' && (
        <InfoBanner variant="warning" title={td.secretNoticeTitle}>
          {td.secretNotice}
        </InfoBanner>
      )}
      {finding.fromRange && (
        <InfoBanner variant="info" title={td.rangeNoticeTitle}>
          {finding.details.rangeManifest ? fill(td.rangeNotice, { manifest: finding.details.rangeManifest }) : td.rangeNoticeNoManifest}
        </InfoBanner>
      )}
      {finding.details.licenceVerdict && (
        <InfoBanner variant={finding.details.licenceVerdict === 'denied' ? 'danger' : 'warning'}>
          {finding.details.licenceVerdict === 'denied' ? td.licenceDenied : td.licenceReview}
        </InfoBanner>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-6">
          <Description finding={finding} />
          <CodeSection finding={finding} />
          <ExplainPanel finding={finding} />
        </div>
        <div className="min-w-0 space-y-6">
          <Properties finding={finding} />
          <History finding={finding} />
          <IssueCard finding={finding} />
        </div>
      </div>
    </DetailPage>
  );
}

function Actions({ finding }: Readonly<{ finding: MergeFindingDetail }>) {
  const { t } = useI18n();
  const td = t.weldmerge.security.detail;
  const canTriage = useCan('merge_security:triage');
  const update = useUpdateMergeFinding();
  const [dismissing, setDismissing] = useState<'any' | 'revoked' | null>(null);

  if (!canTriage) return null;

  const dismiss = async (values: DismissValues) => {
    try {
      await update.mutateAsync({ id: finding.id, input: { status: 'dismissed', ...values } });
      toast.success(td.dismissed);
    } catch {
      toast.error(td.updateFailed);
      throw new Error('dismiss failed');
    }
  };

  const reopen = () =>
    update.mutate(
      { id: finding.id, input: { status: 'open' } },
      { onSuccess: () => toast.success(td.reopened), onError: () => toast.error(td.updateFailed) },
    );

  return (
    <>
      {finding.status === 'open' && (
        <>
          {finding.kind === 'secret' && (
            <Button variant="outline" onClick={() => setDismissing('revoked')}>
              {td.markRevoked}
            </Button>
          )}
          <Button variant="outline" onClick={() => setDismissing('any')}>
            {td.dismiss}
          </Button>
        </>
      )}
      {finding.status === 'dismissed' && (
        <Button variant="outline" onClick={reopen} disabled={update.isPending}>
          {update.isPending && <Loader2 className="animate-spin" />}
          {td.reopen}
        </Button>
      )}
      <DismissDialog
        open={dismissing !== null}
        onOpenChange={(open) => setDismissing(open ? (dismissing ?? 'any') : null)}
        kinds={[finding.kind]}
        defaultResolution={dismissing === 'revoked' ? 'revoked' : undefined}
        onSubmit={dismiss}
      />
    </>
  );
}

function Description({ finding }: Readonly<{ finding: MergeFindingDetail }>) {
  const { t } = useI18n();
  const td = t.weldmerge.security.detail;
  const text = finding.details.description ?? finding.summary;
  const references = (finding.details.references ?? []).map((url) => ({ url, href: safeHref(url) }));

  return (
    <SectionCard title={td.summary}>
      <div className="space-y-4">
        {/* Advisory text is data: shown as plain text, never as HTML or Markdown. */}
        <p className="whitespace-pre-wrap break-words text-sm">{text ?? td.noSummary}</p>
        {finding.details.resolution && (
          <div>
            <h3 className="mb-1 text-sm font-medium">{td.fixText}</h3>
            <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{finding.details.resolution}</p>
          </div>
        )}
        {finding.details.note && <p className="text-sm text-muted-foreground">{finding.details.note}</p>}
        {references.length > 0 && (
          <div>
            <h3 className="mb-1 text-sm font-medium">{td.references}</h3>
            <ul className="space-y-1 text-sm">
              {references.map(({ url, href }) => (
                <li key={url} className="truncate">
                  {href ? (
                    <a href={href} target="_blank" rel="noopener noreferrer" className="text-primary underline-offset-4 hover:underline">
                      {url}
                    </a>
                  ) : (
                    <span className="text-muted-foreground">{url}</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </SectionCard>
  );
}

function CodeSection({ finding }: Readonly<{ finding: MergeFindingDetail }>) {
  const { t } = useI18n();
  const td = t.weldmerge.security.detail;
  const providerUrl = safeHref(finding.providerUrl);
  const location = formatLocation(finding.filePath, finding.startLine, finding.endLine);
  if (!location && !finding.snippet && !finding.secretPreview) return null;

  return (
    <SectionCard
      title={finding.kind === 'secret' ? td.file : td.snippet}
      action={
        providerUrl && (
          <Button asChild variant="outline" size="sm">
            <a href={providerUrl} target="_blank" rel="noopener noreferrer">
              <ExternalLink />
              {fill(td.openAtProvider, { provider: t.weldmerge.provider[finding.repository.provider] })}
            </a>
          </Button>
        )
      }
    >
      <div className="space-y-3">
        {location && <p className="break-all font-mono text-xs text-muted-foreground">{location}</p>}
        {finding.secretPreview && (
          <p className="text-sm">
            <span className="text-muted-foreground">{td.secretPreview}: </span>
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{finding.secretPreview}</code>
          </p>
        )}
        {finding.snippet ? (
          // A text node, so whatever the file contains is shown, never run.
          <pre className="overflow-x-auto rounded-md border bg-muted/40 p-3 text-xs leading-relaxed">
            <code>{finding.snippet}</code>
          </pre>
        ) : (
          finding.kind !== 'dependency' && <p className="text-sm text-muted-foreground">{td.snippetNotStored}</p>
        )}
      </div>
    </SectionCard>
  );
}

type SecurityLabels = ReturnType<typeof useI18n>['t']['weldmerge']['security'];

/** The advisory's scores: CVSS, EPSS and, for a dependency, whether it is known exploited. */
function scoreFields(finding: MergeFindingDetail, ts: SecurityLabels): FieldGridField[] {
  const td = ts.detail;
  const fields: FieldGridField[] = [];
  if (finding.cvssScore != null) {
    const score = String(finding.cvssScore);
    fields.push({ label: td.cvss, value: finding.cvssVector ? `${score} (${finding.cvssVector})` : score });
  }
  if (finding.epss != null && finding.epssPercentile != null) {
    fields.push({
      label: td.epss,
      value: fill(td.epssValue, { percent: percent(finding.epss), percentile: percent(finding.epssPercentile) }),
    });
  }
  if (finding.kind === 'dependency') {
    fields.push({ label: td.kev, value: finding.knownExploited ? td.kevValue : td.notKev });
  }
  return fields;
}

/** The package a finding is about: name, installed and fixed versions, scope. */
function packageFields(finding: MergeFindingDetail, ts: SecurityLabels): FieldGridField[] {
  const td = ts.detail;
  const fields: FieldGridField[] = [];
  if (finding.packageName) fields.push({ label: td.package, value: finding.packageName });
  if (finding.installedVersion) fields.push({ label: td.installedVersion, value: finding.installedVersion });
  if (finding.kind === 'dependency') {
    const fixed = finding.fixedVersions.length > 0 ? finding.fixedVersions.join(', ') : td.noFix;
    fields.push({ label: td.fixedVersion, value: fixed });
  }
  if (finding.dependencyScope) {
    const scope = ts.scope[finding.dependencyScope as keyof typeof ts.scope] ?? finding.dependencyScope;
    fields.push({ label: td.scope, value: scope });
  }
  return fields;
}

function Properties({ finding }: Readonly<{ finding: MergeFindingDetail }>) {
  const { t } = useI18n();
  const td = t.weldmerge.security.detail;
  const ts = t.weldmerge.security;
  const cwe = finding.details.cwe ?? [];
  const owasp = finding.details.owasp ?? [];

  const fields: FieldGridField[] = [
    {
      label: finding.kind === 'dependency' ? td.advisory : td.rule,
      value: <span className="break-all font-mono text-xs">{finding.ruleId}</span>,
    },
    ...(finding.aliases.length > 0
      ? [{ label: td.aliases, value: <span className="break-all font-mono text-xs">{finding.aliases.join(', ')}</span> }]
      : []),
    { label: ts.findings.columns.severity, value: ts.severity[finding.severity] },
    ...scoreFields(finding, ts),
    ...packageFields(finding, ts),
    ...(cwe.length > 0 ? [{ label: td.cwe, value: cwe.join(', ') }] : []),
    ...(owasp.length > 0 ? [{ label: td.owasp, value: owasp.join(', ') }] : []),
  ];

  return (
    <SectionCard title={td.properties}>
      <FieldGrid fields={fields} className="sm:grid-cols-1" />
    </SectionCard>
  );
}

function History({ finding }: Readonly<{ finding: MergeFindingDetail }>) {
  const { t, language } = useI18n();
  const td = t.weldmerge.security.detail;
  const ts = t.weldmerge.security;
  const date = (iso: string) => formatMediumDate(iso, language);
  const pr = finding.introducedByPullRequest;
  const prHref = safeHref(pr?.url);
  const prText = pr ? fill(td.introducedBy, { number: pr.number, title: pr.title }) : '';

  return (
    <SectionCard title={td.history}>
      <ul className="space-y-2 text-sm">
        <li>{fill(td.firstSeen, { date: date(finding.firstSeenAt) })}</li>
        {pr && (
          <li>
            {prHref ? (
              <a href={prHref} target="_blank" rel="noopener noreferrer" className="text-primary underline-offset-4 hover:underline">
                {prText}
              </a>
            ) : (
              prText
            )}
          </li>
        )}
        {finding.status === 'open' && finding.slaDueAt && <li>{fill(td.slaDue, { date: date(finding.slaDueAt) })}</li>}
        <li>{fill(td.lastSeen, { date: date(finding.lastSeenAt) })}</li>
        {finding.fixedAt && <li>{fill(td.fixedAt, { date: date(finding.fixedAt) })}</li>}
        {finding.status === 'dismissed' && finding.resolution && (
          <li>
            {fill(td.dismissedAs, { resolution: ts.resolution[finding.resolution].toLowerCase() })}
            {finding.dismissedUntil && ` · ${fill(td.dismissedUntil, { date: date(finding.dismissedUntil) })}`}
            {finding.triagedAt && ` · ${fill(td.triagedAt, { date: date(finding.triagedAt) })}`}
          </li>
        )}
        {finding.status === 'dismissed' && finding.resolutionNote && (
          <li className="whitespace-pre-wrap break-words text-muted-foreground">
            {td.note}: {finding.resolutionNote}
          </li>
        )}
      </ul>
    </SectionCard>
  );
}

function IssueCard({ finding }: Readonly<{ finding: MergeFindingDetail }>) {
  const { t } = useI18n();
  const td = t.weldmerge.security.detail;
  const canTriage = useCan('merge_security:triage');
  const canCreate = useCan('merge_issues:create');
  const create = useCreateMergeFindingIssue();
  const [picking, setPicking] = useState(false);
  const allowed = canTriage && canCreate;

  const onResult = (linked: boolean) => ({
    onSuccess: (result: { key: string }) => toast.success(fill(linked ? td.issueLinked : td.issueCreated, { key: result.key })),
    onError: () => toast.error(td.issueFailed),
  });

  return (
    <SectionCard title={td.issue}>
      {finding.issue ? (
        <Link href={`/weldmerge/issues/${finding.issue.key}`} className="block rounded-md border p-3 text-sm hover:bg-muted/60">
          <span className="font-medium">{finding.issue.key}</span> <span>{finding.issue.title}</span>
        </Link>
      ) : (
        <p className="text-sm text-muted-foreground">{td.noIssue}</p>
      )}
      {allowed && !finding.issue && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => create.mutate({ id: finding.id }, onResult(false))} disabled={create.isPending}>
            {create.isPending ? <Loader2 className="animate-spin" /> : <ShieldAlert />}
            {create.isPending ? td.creatingIssue : td.createIssue}
          </Button>
          <LinkIssuePopover
            excludeIds={[]}
            pending={create.isPending}
            open={picking}
            onOpenChange={setPicking}
            onPick={(issueId) => {
              setPicking(false);
              create.mutate({ id: finding.id, input: { issueId } }, onResult(true));
            }}
          />
        </div>
      )}
    </SectionCard>
  );
}
