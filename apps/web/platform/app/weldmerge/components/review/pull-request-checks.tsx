/**
 * A pull request's Checks tab: every check on its head commit, read live from
 * the provider (`GET /pull-requests/:id/checks`), failing ones first. Each row
 * links to its run on the provider. The list refetches when a webhook changes
 * the pull request, and every 30 seconds while a check is still running.
 */

import type { ReactNode } from 'react';
import { CircleCheck, CircleDashed, CircleMinus, CircleSlash, CircleX, ExternalLink, Loader2 } from 'lucide-react';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import type { MergeProvider } from '@weldsuite/app-api-client/schemas/weldmerge';
import type { MergeCheckStatus, MergePullRequestCheck } from '@weldsuite/app-api-client/schemas/weldmerge-review';
import { TabEmptyState, IssuesIllustration } from '@/components/objects/_shared/tab-empty-state';
import { useMergePullRequestChecks } from '@/hooks/queries/use-weldmerge-review-queries';
import { useI18n } from '@/lib/i18n/provider';
import { ChecksIndicator } from '../primitives';
import { fill, formatDuration, relativeTime } from '../../lib/format';
import { safeHref } from '../../security/lib/security';

/** Decorative: each row says its result in words next to it. */
const STATUS_ICON: Record<MergeCheckStatus, ReactNode> = {
  failure: <CircleX aria-hidden className="size-4 shrink-0 text-red-500" />,
  pending: <Loader2 aria-hidden className="size-4 shrink-0 text-amber-500 motion-safe:animate-spin" />,
  success: <CircleCheck aria-hidden className="size-4 shrink-0 text-emerald-600" />,
  neutral: <CircleMinus aria-hidden className="size-4 shrink-0 text-muted-foreground" />,
  cancelled: <CircleSlash aria-hidden className="size-4 shrink-0 text-muted-foreground" />,
  skipped: <CircleDashed aria-hidden className="size-4 shrink-0 text-muted-foreground" />,
};

const ROW_CLASS =
  'flex items-center gap-3 px-4 py-3 border-b border-gray-200/70 dark:border-border';

function CheckRow({ check, provider }: Readonly<{ check: MergePullRequestCheck; provider: string }>) {
  const { t, language } = useI18n();
  const tm = t.weldmerge;
  const tc = tm.reviewing.checks;
  const detail = [tc.status[check.status], check.source, check.description].filter(Boolean).join(' · ');
  const duration = formatDuration(check.startedAt, check.completedAt, language);
  // Whoever posts a check sets its link: only an http(s) one becomes a link.
  const href = safeHref(check.url);
  let timing: ReactNode = null;
  if (check.status === 'pending' && check.startedAt) {
    timing = fill(tc.startedAt, { time: relativeTime(check.startedAt, language, tm.justNow) });
  } else if (duration) {
    timing = <span title={fill(tc.tookDuration, { duration })}>{duration}</span>;
  }

  const body = (
    <>
      {STATUS_ICON[check.status]}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-foreground">{check.name}</span>
        <span className="block truncate text-xs text-muted-foreground">{detail}</span>
      </span>
      {timing && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{timing}</span>}
    </>
  );

  return (
    <li>
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className={`${ROW_CLASS} hover:bg-gray-50 dark:hover:bg-secondary/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring`}
        >
          {body}
          <ExternalLink aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="sr-only">{fill(tc.opensOnProvider, { provider })}</span>
        </a>
      ) : (
        <div className={ROW_CLASS}>{body}</div>
      )}
    </li>
  );
}

export function PullRequestChecks({
  pullRequestId,
  provider,
}: Readonly<{ pullRequestId: string; provider: MergeProvider }>) {
  const { t } = useI18n();
  const tm = t.weldmerge;
  const tc = tm.reviewing.checks;
  const query = useMergePullRequestChecks(pullRequestId);

  if (query.isLoading) return <PageLoader fullScreen={false} />;
  if (query.isError || !query.data) {
    return (
      <div className="p-4">
        <ErrorState message={tc.loadFailed} retryLabel={tm.retry} onRetry={() => void query.refetch()} />
      </div>
    );
  }

  const { checks, headSha, status } = query.data;
  if (checks.length === 0) {
    return <TabEmptyState illustration={<IssuesIllustration />} title={tc.empty} description={tc.emptyDescription} bare />;
  }
  // The commit sits where the language puts `{sha}`.
  const [beforeSha = '', afterSha = ''] = tc.onCommit.split('{sha}');

  return (
    <div>
      <div className="flex items-center justify-between gap-3 border-b border-gray-200/70 px-4 py-2 dark:border-border">
        <ChecksIndicator status={status} withLabel />
        {headSha && (
          <span className="truncate text-xs text-muted-foreground">
            {beforeSha}
            <code className="rounded bg-muted px-1">{headSha.slice(0, 7)}</code>
            {afterSha}
          </span>
        )}
      </div>
      {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- Safari drops the list semantics of a list without bullets. */}
      <ul role="list">
        {checks.map((check) => (
          <CheckRow key={check.id} check={check} provider={tm.provider[provider]} />
        ))}
      </ul>
    </div>
  );
}
