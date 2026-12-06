import type { MergeFinding } from '@weldsuite/app-api-client/schemas/weldmerge-security';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { findingSubject, slaState } from '../lib/security';
import { KnownExploitedBadge, MergeSeverityBadge } from './security-badges';

/** The path of a finding's detail page. */
export const findingPath = (id: string) => `/weldmerge/security/findings/${id}`;

/** A finding as a compact link row: severity, title, what it is about, where, and whether it is overdue. */
export function FindingRow({ finding }: Readonly<{ finding: MergeFinding }>) {
  const { t } = useI18n();
  const ts = t.weldmerge.security;
  const subject = findingSubject(finding);
  const overdue = slaState(finding) === 'overdue';

  return (
    <Link
      href={findingPath(finding.id)}
      className="flex items-center gap-3 px-6 py-2.5 text-sm hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none"
    >
      <MergeSeverityBadge severity={finding.severity} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{finding.title}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {[finding.repository.fullName, subject].filter(Boolean).join(' · ')}
        </span>
      </span>
      {finding.knownExploited && <KnownExploitedBadge className="hidden sm:inline-flex" />}
      {overdue && <span className="shrink-0 text-xs font-medium text-destructive">{ts.findings.overdue}</span>}
    </Link>
  );
}
