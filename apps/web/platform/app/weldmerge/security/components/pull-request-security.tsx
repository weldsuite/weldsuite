import { Loader2, ShieldCheck } from 'lucide-react';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import type { MergeIntroducedFinding } from '@weldsuite/app-api-client/schemas/weldmerge-security';
import { useMergePullRequestSecurity } from '@/hooks/queries/use-merge-security-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { fill } from '../../lib/format';
import { findingsHref, introducedSubject } from '../lib/security';
import { ConclusionBadge, KnownExploitedBadge, MergeSeverityBadge } from './security-badges';

function IntroducedRow({ item }: Readonly<{ item: MergeIntroducedFinding }>) {
  const { t } = useI18n();
  const tp = t.weldmerge.security.pullRequest;
  const subject = introducedSubject(item);
  const notes = [
    item.fixedVersions && item.fixedVersions.length > 0 ? fill(tp.fixedIn, { version: item.fixedVersions[0] ?? '' }) : null,
    item.fromRange ? tp.fromRange : null,
    item.development ? tp.development : null,
    item.licence ? fill(tp.licence, { licence: item.licence }) : null,
    item.secretPreview ? fill(tp.secretPreview, { preview: item.secretPreview }) : null,
  ].filter((note): note is string => Boolean(note));

  return (
    <li className="flex items-start gap-3 px-4 py-2.5">
      <MergeSeverityBadge severity={item.severity} className="mt-0.5" />
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="truncate text-sm font-medium">{item.title}</p>
        {subject && <p className="truncate font-mono text-xs text-muted-foreground">{subject}</p>}
        {notes.length > 0 && <p className="text-xs text-muted-foreground">{notes.join(' · ')}</p>}
      </div>
      {item.knownExploited && <KnownExploitedBadge className="shrink-0" />}
    </li>
  );
}

/**
 * The *Security* tab of a pull request: the state of its latest scan, the
 * check's conclusion and what the pull request introduced compared with its
 * base. While the scan is queued or running the query polls, so the tab fills
 * in by itself.
 */
export function PullRequestSecurity({ pullRequestId }: Readonly<{ pullRequestId: string }>) {
  const { t } = useI18n();
  const tm = t.weldmerge;
  const tp = tm.security.pullRequest;
  const query = useMergePullRequestSecurity(pullRequestId);

  if (query.isLoading) return <PageLoader fullScreen={false} />;
  if (query.isError || !query.data) {
    return <ErrorState message={tm.security.loadFailed} retryLabel={tm.retry} onRetry={() => void query.refetch()} />;
  }

  const { scan, introduced, conclusion } = query.data;

  if (!scan) {
    return (
      <div className="space-y-1 p-4">
        <h3 className="text-sm font-semibold">{tp.noScan}</h3>
        <p className="text-sm text-muted-foreground">{tp.noScanHint}</p>
      </div>
    );
  }

  const inProgress = scan.status === 'queued' || scan.status === 'running';
  const items = introduced.length > 0 ? introduced : (scan.introduced ?? []);

  let state: string | null = null;
  if (scan.status === 'queued') state = tp.queued;
  else if (scan.status === 'running') state = tp.running;
  else if (scan.status === 'skipped') state = tp.skipped;
  else if (scan.status === 'failed') state = scan.errorMessage ? `${tp.failed}: ${scan.errorMessage}` : tp.failed;

  return (
    <div className="space-y-4 py-4">
      <div className="flex flex-wrap items-center gap-2 px-4">
        <h3 className="text-sm font-semibold">{tp.title}</h3>
        {conclusion && <ConclusionBadge conclusion={conclusion} />}
        {scan.commitSha && <span className="font-mono text-xs text-muted-foreground">{fill(tp.commit, { sha: scan.commitSha.slice(0, 7) })}</span>}
      </div>

      <div aria-live="polite" className="px-4">
        {state && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            {inProgress && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            {state}
          </p>
        )}
      </div>

      {!inProgress && scan.status !== 'failed' && scan.status !== 'skipped' && (
        <section aria-label={tp.introduced}>
          <div className="flex items-center justify-between gap-2 px-4 pb-1">
            <h4 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{tp.introduced}</h4>
            {items.length > 0 && <span className="text-xs text-muted-foreground">{fill(tp.introducedCount, { count: items.length })}</span>}
          </div>
          {items.length === 0 ? (
            <p className="flex items-center gap-2 px-4 py-2 text-sm text-muted-foreground">
              <ShieldCheck className="size-4 text-success" aria-hidden="true" />
              {tp.clear}
            </p>
          ) : (
            <ul className="divide-y">
              {items.map((item) => (
                <IntroducedRow key={item.fingerprint} item={item} />
              ))}
            </ul>
          )}
          {scan.notes.truncated && <p className="px-4 pt-2 text-xs text-muted-foreground">{tp.truncated}</p>}
        </section>
      )}

      <div className="px-4">
        <Link href={findingsHref({ repositoryId: scan.repositoryId })} className="text-sm font-medium text-primary underline-offset-4 hover:underline">
          {tp.viewFindings}
        </Link>
      </div>
    </div>
  );
}
