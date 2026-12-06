import { isApiError } from '@weldsuite/api-client';
/**
 * Pure helpers of the WeldMerge security screens: the findings filters as URL
 * search params, deadline state, labels of a finding's location and grouping
 * of secrets.
 */

import {
  MERGE_FINDING_KINDS,
  MERGE_FINDING_STATUSES,
  MERGE_SEVERITIES,
  MERGE_SEVERITY_RANK,
  type ListMergeFindingsQuery,
  type MergeFinding,
  type MergeFindingKind,
  type MergeFindingStatus,
  type MergeIntroducedFinding,
  type MergeSeverity,
} from '@weldsuite/app-api-client/schemas/weldmerge-security';

export const FINDINGS_PATH = '/weldmerge/security/findings';
export const SECURITY_PATH = '/weldmerge/security';

/** What the findings list filters on; every field is optional and lives in the URL. */
export interface FindingFilters {
  repositoryId?: string;
  kind?: MergeFindingKind;
  severity?: MergeSeverity;
  status?: MergeFindingStatus | 'all';
  q?: string;
  knownExploited?: boolean;
  group?: 'rule';
}

type SearchSource = { get(name: string): string | null };

function oneOf<T extends string>(value: string | null, allowed: readonly T[]): T | undefined {
  return allowed.find((candidate) => candidate === value);
}

/** Filters from the URL: an unknown value is ignored rather than failing the page. */
export function parseFindingFilters(search: SearchSource): FindingFilters {
  const status = search.get('status');
  return {
    repositoryId: search.get('repositoryId') || undefined,
    kind: oneOf(search.get('kind'), MERGE_FINDING_KINDS),
    severity: oneOf(search.get('severity'), MERGE_SEVERITIES),
    status: status === 'all' ? 'all' : oneOf(status, MERGE_FINDING_STATUSES),
    q: search.get('q')?.trim() || undefined,
    knownExploited: search.get('knownExploited') === 'true' ? true : undefined,
    group: search.get('group') === 'rule' ? 'rule' : undefined,
  };
}

/** The URL search string (without `?`) for the filters; defaults stay out of the URL. */
export function findingFiltersToSearch(filters: FindingFilters): string {
  const params = new URLSearchParams();
  if (filters.repositoryId) params.set('repositoryId', filters.repositoryId);
  if (filters.kind) params.set('kind', filters.kind);
  if (filters.severity) params.set('severity', filters.severity);
  if (filters.status && filters.status !== 'open') params.set('status', filters.status);
  if (filters.q) params.set('q', filters.q);
  if (filters.knownExploited) params.set('knownExploited', 'true');
  if (filters.group) params.set('group', filters.group);
  return params.toString();
}

/** The API query for the filters. The list shows open findings unless the status says otherwise. */
export function findingFiltersToQuery(filters: FindingFilters): ListMergeFindingsQuery {
  return {
    repositoryId: filters.repositoryId,
    kind: filters.kind ? [filters.kind] : undefined,
    severity: filters.severity ? [filters.severity] : undefined,
    status: filters.status === 'all' ? undefined : [filters.status ?? 'open'],
    q: filters.q,
    knownExploited: filters.knownExploited,
    limit: 50,
  };
}

export function hasActiveFilters(filters: FindingFilters): boolean {
  return Boolean(
    filters.repositoryId ||
      filters.kind ||
      filters.severity ||
      (filters.status && filters.status !== 'open') ||
      filters.q ||
      filters.knownExploited,
  );
}

/** The path of the findings list with the given filters. */
export function findingsHref(filters: FindingFilters = {}): string {
  const search = findingFiltersToSearch(filters);
  return search ? `${FINDINGS_PATH}?${search}` : FINDINGS_PATH;
}

export type SlaState = 'none' | 'overdue' | 'due';

/** Whether an open finding is past its deadline (`slaDueAt`); fixed and dismissed ones have none that matters. */
export function slaState(finding: Pick<MergeFinding, 'status' | 'slaDueAt'>, now: number = Date.now()): SlaState {
  if (finding.status !== 'open' || !finding.slaDueAt) return 'none';
  const due = Date.parse(finding.slaDueAt);
  if (Number.isNaN(due)) return 'none';
  return due < now ? 'overdue' : 'due';
}

/** The highest severity of a set, `unknown` when empty. */
export function highestSeverity(severities: readonly MergeSeverity[]): MergeSeverity {
  let best: MergeSeverity = 'unknown';
  for (const severity of severities) {
    if (MERGE_SEVERITY_RANK[severity] > MERGE_SEVERITY_RANK[best]) best = severity;
  }
  return best;
}

/** `path:10` or `path:10-12`; the path alone without a line. */
export function formatLocation(
  filePath: string | null | undefined,
  startLine: number | null | undefined,
  endLine: number | null | undefined,
): string | null {
  if (!filePath) return null;
  if (startLine == null) return filePath;
  if (endLine != null && endLine > startLine) return `${filePath}:${startLine}-${endLine}`;
  return `${filePath}:${startLine}`;
}

interface SubjectFields {
  packageName?: string | null;
  installedVersion?: string | null;
  filePath?: string | null;
  startLine?: number | null;
  endLine?: number | null;
}

/** What a finding is about: the package and version, or the file and line. */
export function findingSubject(finding: SubjectFields): string | null {
  if (finding.packageName) {
    return finding.installedVersion ? `${finding.packageName}@${finding.installedVersion}` : finding.packageName;
  }
  return formatLocation(finding.filePath, finding.startLine, finding.endLine);
}

/** A subject line for an introduced finding of a pull request scan. */
export function introducedSubject(item: MergeIntroducedFinding): string | null {
  return findingSubject(item);
}

export interface FindingGroup {
  key: string;
  ruleId: string;
  filePath: string | null;
  findings: MergeFinding[];
}

/**
 * Secret findings grouped by rule and file, other kinds each on their own, in
 * the order the list had them. A rotation closes every finding of the same
 * rule in a file, so triage works on the group.
 */
export function groupFindings(findings: readonly MergeFinding[]): FindingGroup[] {
  const groups = new Map<string, FindingGroup>();
  for (const finding of findings) {
    const key = finding.kind === 'secret' ? `secret:${finding.ruleId}:${finding.filePath ?? ''}` : `one:${finding.id}`;
    const existing = groups.get(key);
    if (existing) existing.findings.push(finding);
    else groups.set(key, { key, ruleId: finding.ruleId, filePath: finding.filePath, findings: [finding] });
  }
  return [...groups.values()];
}

/** Only http(s) links: a reference from an advisory is data and may carry any scheme. */
export function safeHref(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch {
    return null;
  }
}

/** `0.1234` as `12`, `0.0123` as `1.2`. */
export function percent(value: number): string {
  return (value * 100).toFixed(value >= 0.1 ? 0 : 1);
}

/** The `error.details` of an ApiError body, for the codes that carry some. */
export function errorDetails(body: unknown): unknown {
  const error = body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined;
  return error && typeof error === 'object' ? (error as { details?: unknown }).details : undefined;
}

/** Minutes until a `SCAN_RATE_LIMITED` retry, rounded up, at least 1. */
export function retryMinutes(details: unknown): number {
  const seconds =
    details && typeof details === 'object' && typeof (details as { retryAfterSeconds?: unknown }).retryAfterSeconds === 'number'
      ? (details as { retryAfterSeconds: number }).retryAfterSeconds
      : 300;
  return Math.max(1, Math.ceil(seconds / 60));
}

export interface ScanErrorMessages {
  rateLimited: string;
  scanningOff: string;
  scanningUnavailable: string;
  limitReached: string;
  limitReachedUnknown: string;
  fallback: string;
}

/** The message for a refused scan request or scanning toggle (`{minutes}` and `{max}` are filled in). */
export function scanErrorMessage(error: unknown, messages: ScanErrorMessages): string {
  if (!isApiError(error)) return messages.fallback;
  const details = errorDetails(error.body);
  switch (error.code) {
    case 'SCAN_RATE_LIMITED':
      return messages.rateLimited.replace('{minutes}', String(retryMinutes(details)));
    case 'SCANNING_OFF':
      return messages.scanningOff;
    case 'SCANNING_UNAVAILABLE':
      return messages.scanningUnavailable;
    case 'SECURITY_REPOSITORY_LIMIT': {
      const max = details && typeof details === 'object' ? (details as { max?: unknown }).max : undefined;
      return typeof max === 'number' ? messages.limitReached.replace('{max}', String(max)) : messages.limitReachedUnknown;
    }
    default:
      return messages.fallback;
  }
}
