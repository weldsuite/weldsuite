import { ShieldCheck } from 'lucide-react';
import { SectionCard } from '@weldsuite/ui/components/section-card';
import type { MergeReleaseDetailDto } from '@weldsuite/app-api-client/schemas/weldmerge-across';
import { useCan } from '@weldsuite/permissions/react';
import { useFeatureFlag } from '@/hooks/queries/use-feature-flags-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { fill } from '../../lib/format';
import { findingsHref, findingSubject } from '../lib/security';
import { findingPath } from './finding-row';
import { MergeSeverityBadge } from './security-badges';

/**
 * The open critical and high findings of a release's repository, in its
 * sidebar. Informational: it never blocks shipping. Hidden while the feature
 * is off, the repository isn't scanned (`security` is null) or the member
 * can't read security.
 */
export function ReleaseSecurity({ release }: Readonly<{ release: MergeReleaseDetailDto }>) {
  const { t } = useI18n();
  const tr = t.weldmerge.security.release;
  const enabled = useFeatureFlag('weldmerge-security');
  const canRead = useCan('merge_security:read');
  const security = release.security;
  if (!enabled || !canRead || !security) return null;

  const repositoryId = security.findings[0]?.repositoryId;

  return (
    <SectionCard title={tr.title} description={tr.description}>
      <div className="space-y-3">
        {security.critical + security.high === 0 ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <ShieldCheck className="size-4 text-success" aria-hidden="true" />
            {tr.clean}
          </p>
        ) : (
          <>
            <p className="text-sm font-medium">{fill(tr.summary, { critical: security.critical, high: security.high })}</p>
            <ul className="space-y-1">
              {security.findings.map((finding) => (
                <li key={finding.id}>
                  <Link href={findingPath(finding.id)} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
                    <MergeSeverityBadge severity={finding.severity} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{finding.title}</span>
                      {findingSubject(finding) && (
                        <span className="block truncate text-xs text-muted-foreground">{findingSubject(finding)}</span>
                      )}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <Link href={findingsHref(repositoryId ? { repositoryId } : {})} className="font-medium text-primary underline-offset-4 hover:underline">
            {tr.viewAll}
          </Link>
          <span>{tr.shippingNote}</span>
        </div>
      </div>
    </SectionCard>
  );
}
