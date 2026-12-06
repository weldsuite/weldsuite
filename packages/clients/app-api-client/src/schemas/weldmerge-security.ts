/**
 * WeldMerge security scanning: findings, scans, dependencies, the workspace
 * policy and the pull request security report. Zod 4.
 *
 * Mirrors the API contract of `rust/modules/merge/src/security/*`
 * (`/api/merge/security/*`, `/api/merge/repositories/:id/{scans,dependencies,sbom,vex}`,
 * `/api/merge/pull-requests/:id/security`). Rows are the SeaORM entity
 * serialisations; `secretHmac` is never returned.
 *
 * Design: weldsuite-documentation/plans/weldmerge-security-scanning.md.
 */

import { z } from 'zod';
import { MERGE_PROVIDERS } from './weldmerge';

const nonEmptyPatch = { message: 'Nothing to update' } as const;

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/** Most severe first. */
export const MERGE_SEVERITIES = ['critical', 'high', 'medium', 'low', 'unknown'] as const;
export type MergeSeverity = (typeof MERGE_SEVERITIES)[number];

export const MERGE_FINDING_KINDS = ['dependency', 'secret', 'code', 'config', 'licence'] as const;
export type MergeFindingKind = (typeof MERGE_FINDING_KINDS)[number];

export const MERGE_FINDING_STATUSES = ['open', 'fixed', 'dismissed'] as const;
export type MergeFindingStatus = (typeof MERGE_FINDING_STATUSES)[number];

export const MERGE_FINDING_RESOLUTIONS = [
  'false_positive',
  'accepted_risk',
  'not_affected',
  'wont_fix',
  'revoked',
] as const;
export type MergeFindingResolution = (typeof MERGE_FINDING_RESOLUTIONS)[number];

export const MERGE_SCAN_STATUSES = ['queued', 'running', 'succeeded', 'partial', 'failed', 'skipped', 'canceled'] as const;
export type MergeScanStatus = (typeof MERGE_SCAN_STATUSES)[number];

export const MERGE_SCAN_TRIGGERS = ['enabled', 'push', 'pull_request', 'manual', 'rematch', 'rescan'] as const;
export type MergeScanTrigger = (typeof MERGE_SCAN_TRIGGERS)[number];

export const MERGE_SCAN_MODES = ['full', 'manifests_only', 'rematch'] as const;
export type MergeScanMode = (typeof MERGE_SCAN_MODES)[number];

export const MERGE_SCAN_CONCLUSIONS = ['success', 'failure', 'neutral'] as const;
export type MergeScanConclusion = (typeof MERGE_SCAN_CONCLUSIONS)[number];

export const MERGE_LICENCE_MODES = ['report', 'fail'] as const;
export type MergeLicenceMode = (typeof MERGE_LICENCE_MODES)[number];

export const MERGE_SBOM_FORMATS = ['cyclonedx', 'spdx'] as const;
export type MergeSbomFormat = (typeof MERGE_SBOM_FORMATS)[number];

/** `critical` > `high` > … > `unknown`; a higher number is worse. */
export const MERGE_SEVERITY_RANK: Record<MergeSeverity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  unknown: 0,
};

/** Whether `severity` is at or above `threshold` (`unknown` is never at or above anything but itself). */
export function isSeverityAtLeast(severity: MergeSeverity, threshold: MergeSeverity): boolean {
  return MERGE_SEVERITY_RANK[severity] >= MERGE_SEVERITY_RANK[threshold];
}

// ---------------------------------------------------------------------------
// Shared shapes
// ---------------------------------------------------------------------------

export const mergeRepositoryRefSchema = z.object({
  id: z.string(),
  fullName: z.string(),
  provider: z.enum(MERGE_PROVIDERS),
  url: z.string().nullable(),
});
export type MergeRepositoryRef = z.infer<typeof mergeRepositoryRefSchema>;

/** `{ [severity]: n }`; a severity is missing when none. */
export const mergeSeverityCountsSchema = z.record(z.string(), z.number());
export type MergeSeverityCounts = z.infer<typeof mergeSeverityCountsSchema>;

/** `{ [kind]: { [severity]: n } }`. */
export const mergeScanCountsSchema = z.record(z.string(), mergeSeverityCountsSchema);
export type MergeScanCounts = z.infer<typeof mergeScanCountsSchema>;

export const mergeScanSummarySchema = z.object({
  id: z.string(),
  status: z.enum(MERGE_SCAN_STATUSES),
  trigger: z.enum(MERGE_SCAN_TRIGGERS),
  mode: z.enum(MERGE_SCAN_MODES),
  commitSha: z.string().nullable(),
  finishedAt: z.string().nullable(),
  queuedAt: z.string(),
  counts: mergeScanCountsSchema,
});
export type MergeScanSummary = z.infer<typeof mergeScanSummarySchema>;

// ---------------------------------------------------------------------------
// Findings
// ---------------------------------------------------------------------------

/** What `details` may hold. Every key is optional; unknown keys are kept. */
export const mergeFindingDetailsSchema = z.looseObject({
  references: z.array(z.string()).optional(),
  cwe: z.array(z.string()).optional(),
  owasp: z.array(z.string()).optional(),
  /** IaC fix text. */
  resolution: z.string().optional(),
  description: z.string().optional(),
  rangeManifest: z.string().optional(),
  licenceVerdict: z.enum(['denied', 'review']).optional(),
  note: z.string().optional(),
});
export type MergeFindingDetails = z.infer<typeof mergeFindingDetailsSchema>;

export const mergeFindingSchema = z.object({
  id: z.string(),
  repositoryId: z.string(),
  kind: z.enum(MERGE_FINDING_KINDS),
  fingerprint: z.string(),
  ruleId: z.string(),
  aliases: z.array(z.string()),
  title: z.string(),
  summary: z.string().nullable(),
  severity: z.enum(MERGE_SEVERITIES),
  severityRank: z.number(),
  cvssScore: z.number().nullable(),
  cvssVector: z.string().nullable(),
  epss: z.number().nullable(),
  epssPercentile: z.number().nullable(),
  knownExploited: z.boolean(),
  purl: z.string().nullable(),
  packageName: z.string().nullable(),
  installedVersion: z.string().nullable(),
  fixedVersions: z.array(z.string()),
  dependencyId: z.string().nullable(),
  fromRange: z.boolean(),
  dependencyScope: z.string().nullable(),
  filePath: z.string().nullable(),
  startLine: z.number().nullable(),
  endLine: z.number().nullable(),
  /** Plain text. Render it escaped, never as HTML. Null when snippets are not stored. */
  snippet: z.string().nullable(),
  /** A masked preview of a secret (never the value). */
  secretPreview: z.string().nullable(),
  tags: z.array(z.string()),
  details: mergeFindingDetailsSchema,
  status: z.enum(MERGE_FINDING_STATUSES),
  resolution: z.enum(MERGE_FINDING_RESOLUTIONS).nullable(),
  resolutionNote: z.string().nullable(),
  dismissedUntil: z.string().nullable(),
  triagedByUserId: z.string().nullable(),
  triagedAt: z.string().nullable(),
  issueId: z.string().nullable(),
  introducedByPullRequestId: z.string().nullable(),
  firstSeenScanId: z.string(),
  lastSeenScanId: z.string(),
  firstSeenAt: z.string(),
  lastSeenAt: z.string(),
  fixedAt: z.string().nullable(),
  slaDueAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  repository: mergeRepositoryRefSchema,
});
export type MergeFinding = z.infer<typeof mergeFindingSchema>;

export const mergeFindingIssueRefSchema = z.object({
  id: z.string(),
  key: z.string(),
  title: z.string(),
  status: z.string(),
});
export type MergeFindingIssueRef = z.infer<typeof mergeFindingIssueRefSchema>;

export const mergeFindingPullRequestRefSchema = z.object({
  id: z.string(),
  number: z.number(),
  title: z.string(),
  url: z.string(),
});
export type MergeFindingPullRequestRef = z.infer<typeof mergeFindingPullRequestRefSchema>;

export const mergeFindingDetailSchema = mergeFindingSchema.extend({
  firstSeenScan: mergeScanSummarySchema.nullable(),
  lastSeenScan: mergeScanSummarySchema.nullable(),
  introducedByPullRequest: mergeFindingPullRequestRefSchema.nullable(),
  issue: mergeFindingIssueRefSchema.nullable(),
  providerUrl: z.string().nullable(),
});
export type MergeFindingDetail = z.infer<typeof mergeFindingDetailSchema>;

/** `GET /security/findings`. Kind, severity and status accept comma lists. */
export const listMergeFindingsQuerySchema = z.object({
  repositoryId: z.string().optional(),
  teamId: z.string().optional(),
  kind: z.array(z.enum(MERGE_FINDING_KINDS)).optional(),
  severity: z.array(z.enum(MERGE_SEVERITIES)).optional(),
  status: z.array(z.enum(MERGE_FINDING_STATUSES)).optional(),
  q: z.string().optional(),
  knownExploited: z.boolean().optional(),
  cursor: z.string().optional(),
  limit: z.number().int().min(1).max(100).optional(),
});
export type ListMergeFindingsQuery = z.input<typeof listMergeFindingsQuerySchema>;

const noteField = z.string().max(2000);

/** `PATCH /security/findings/:id`: dismiss (needs a resolution) or reopen. */
export const updateMergeFindingSchema = z
  .object({
    status: z.enum(['open', 'dismissed']),
    resolution: z.enum(MERGE_FINDING_RESOLUTIONS),
    note: noteField.nullable(),
    dismissedUntil: z.string().nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, nonEmptyPatch)
  .refine((v) => v.status !== 'dismissed' || v.resolution !== undefined, {
    message: 'A dismissal needs a resolution',
    path: ['resolution'],
  });
export type UpdateMergeFindingInput = z.input<typeof updateMergeFindingSchema>;

/** `POST /security/findings/bulk`. */
export const bulkMergeFindingsSchema = z
  .object({
    ids: z.array(z.string().min(1)).min(1).max(500),
    action: z.enum(['dismiss', 'reopen']),
    resolution: z.enum(MERGE_FINDING_RESOLUTIONS).optional(),
    note: noteField.nullish(),
    dismissedUntil: z.string().nullish(),
  })
  .refine((v) => v.action !== 'dismiss' || v.resolution !== undefined, {
    message: 'A dismissal needs a resolution',
    path: ['resolution'],
  });
export type BulkMergeFindingsInput = z.input<typeof bulkMergeFindingsSchema>;

export const mergeBulkFindingsResultSchema = z.object({ updated: z.number() });
export type MergeBulkFindingsResult = z.infer<typeof mergeBulkFindingsResultSchema>;

/** `POST /security/findings/:id/issue`: with `issueId` links an existing issue, otherwise creates one. */
export const createMergeFindingIssueSchema = z.object({
  issueId: z.string().min(1).optional(),
  teamId: z.string().min(1).optional(),
});
export type CreateMergeFindingIssueInput = z.input<typeof createMergeFindingIssueSchema>;

export const mergeFindingIssueResultSchema = z.object({
  issueId: z.string(),
  key: z.string(),
  created: z.boolean(),
});
export type MergeFindingIssueResult = z.infer<typeof mergeFindingIssueResultSchema>;

/** `POST /security/findings/issues`: dependency findings are grouped per package. */
export const createMergeFindingIssuesSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(100),
  teamId: z.string().min(1).optional(),
});
export type CreateMergeFindingIssuesInput = z.input<typeof createMergeFindingIssuesSchema>;

export const mergeFindingIssuesResultSchema = z.object({
  issues: z.array(z.object({ issueId: z.string(), key: z.string(), findingIds: z.array(z.string()) })),
});
export type MergeFindingIssuesResult = z.infer<typeof mergeFindingIssuesResultSchema>;

/** `POST /security/findings/:id/explain`. Charged in credits. */
export const MERGE_EXPLAIN_MODES = ['explain', 'fix'] as const;
export type MergeExplainMode = (typeof MERGE_EXPLAIN_MODES)[number];

export const explainMergeFindingSchema = z.object({ mode: z.enum(MERGE_EXPLAIN_MODES) });
export type ExplainMergeFindingInput = z.input<typeof explainMergeFindingSchema>;

export const mergeFindingExplanationSchema = z.object({
  /** Markdown. */
  text: z.string(),
  model: z.string(),
});
export type MergeFindingExplanation = z.infer<typeof mergeFindingExplanationSchema>;

// ---------------------------------------------------------------------------
// Scans
// ---------------------------------------------------------------------------

export const mergeScanStepSchema = z.object({
  name: z.string(),
  ok: z.boolean(),
  durationMs: z.number(),
  error: z.string().optional(),
});
export type MergeScanStep = z.infer<typeof mergeScanStepSchema>;

export const mergeScanNotesSchema = z.looseObject({
  dropped: z.record(z.string(), z.number()).optional(),
  truncated: z.boolean().optional(),
  rejected: z.number().optional(),
  vulndb: z.enum(['off', 'unavailable']).optional(),
  manifestsOnly: z.boolean().optional(),
  checksPermission: z.literal('missing').optional(),
  steps: z.array(mergeScanStepSchema).optional(),
});
export type MergeScanNotes = z.infer<typeof mergeScanNotesSchema>;

/** One item of a pull request scan's `introduced` (never a secret value). */
export const mergeIntroducedFindingSchema = z.object({
  kind: z.enum(MERGE_FINDING_KINDS),
  severity: z.enum(MERGE_SEVERITIES),
  fingerprint: z.string(),
  ruleId: z.string(),
  title: z.string(),
  filePath: z.string().nullish(),
  startLine: z.number().nullish(),
  endLine: z.number().nullish(),
  packageName: z.string().nullish(),
  installedVersion: z.string().nullish(),
  fixedVersions: z.array(z.string()).optional(),
  licence: z.string().nullish(),
  secretPreview: z.string().nullish(),
  knownExploited: z.boolean().optional(),
  fromRange: z.boolean().optional(),
  development: z.boolean().optional(),
});
export type MergeIntroducedFinding = z.infer<typeof mergeIntroducedFindingSchema>;

export const mergeScanSchema = z.object({
  id: z.string(),
  repositoryId: z.string(),
  pullRequestId: z.string().nullable(),
  ref: z.string().nullable(),
  commitSha: z.string().nullable(),
  baseSha: z.string().nullable(),
  trigger: z.enum(MERGE_SCAN_TRIGGERS),
  mode: z.enum(MERGE_SCAN_MODES),
  requestedByUserId: z.string().nullable(),
  status: z.enum(MERGE_SCAN_STATUSES),
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
  scanners: z.record(z.string(), z.string()),
  vulndbVersion: z.string().nullable(),
  counts: mergeScanCountsSchema,
  introduced: z.array(mergeIntroducedFindingSchema).nullable(),
  notes: mergeScanNotesSchema,
  conclusion: z.enum(MERGE_SCAN_CONCLUSIONS).nullable(),
  queuedAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  bytesScanned: z.number().nullable(),
  filesScanned: z.number().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  repository: mergeRepositoryRefSchema,
});
export type MergeScan = z.infer<typeof mergeScanSchema>;

export const listMergeScansQuerySchema = z.object({
  repositoryId: z.string().optional(),
  pullRequestId: z.string().optional(),
  status: z.enum(MERGE_SCAN_STATUSES).optional(),
  cursor: z.string().optional(),
  limit: z.number().int().min(1).max(100).optional(),
});
export type ListMergeScansQuery = z.input<typeof listMergeScansQuerySchema>;

/** `GET /pull-requests/:id/security`. */
export const mergePullRequestSecuritySchema = z.object({
  scan: mergeScanSchema.nullable(),
  introduced: z.array(mergeIntroducedFindingSchema),
  conclusion: z.enum(MERGE_SCAN_CONCLUSIONS).nullable(),
});
export type MergePullRequestSecurity = z.infer<typeof mergePullRequestSecuritySchema>;

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

export const mergeSecurityOverviewSchema = z.object({
  totals: z.object({
    open: z.number(),
    critical: z.number(),
    high: z.number(),
    medium: z.number(),
    low: z.number(),
    unknown: z.number(),
    knownExploited: z.number(),
    slaBreached: z.number(),
  }),
  byKind: z.record(z.string(), mergeSeverityCountsSchema),
  repositories: z.array(
    z.object({
      repository: mergeRepositoryRefSchema,
      securityScan: z.boolean(),
      open: z.number(),
      critical: z.number(),
      high: z.number(),
      knownExploited: z.number(),
      lastScan: mergeScanSummarySchema.nullable(),
    }),
  ),
  slaBreaches: z.array(mergeFindingSchema),
  trend: z.array(z.object({ date: z.string(), opened: z.number(), fixed: z.number() })),
  scanning: z.object({
    available: z.boolean(),
    vulndb: z.object({ version: z.string(), refreshedAt: z.string() }).nullable(),
    scannedRepositories: z.number(),
    maxRepositories: z.number(),
  }),
});
export type MergeSecurityOverview = z.infer<typeof mergeSecurityOverviewSchema>;

// ---------------------------------------------------------------------------
// Dependencies, SBOM, VEX
// ---------------------------------------------------------------------------

export const mergeDependencySchema = z.object({
  id: z.string(),
  repositoryId: z.string(),
  dependencyKey: z.string(),
  manifestPath: z.string(),
  ecosystem: z.string(),
  name: z.string(),
  version: z.string(),
  purl: z.string(),
  direct: z.boolean().nullable(),
  scope: z.string(),
  fromRange: z.boolean(),
  /** SPDX ids; empty or `["unknown"]`-like when the lockfile has none. */
  licences: z.array(z.string()),
  licenceSource: z.string().nullable(),
  firstSeenAt: z.string(),
  lastSeenScanId: z.string(),
  openFindings: z.number(),
});
export type MergeDependency = z.infer<typeof mergeDependencySchema>;

export const listMergeDependenciesQuerySchema = z.object({
  q: z.string().optional(),
  ecosystem: z.string().optional(),
  scope: z.string().optional(),
  direct: z.boolean().optional(),
  cursor: z.string().optional(),
  limit: z.number().int().min(1).max(200).optional(),
});
export type ListMergeDependenciesQuery = z.input<typeof listMergeDependenciesQuerySchema>;

// ---------------------------------------------------------------------------
// Settings (the workspace policy)
// ---------------------------------------------------------------------------

/** Days to fix per severity; a missing or null severity has no deadline. */
export const mergeSlaDaysSchema = z.object({
  critical: z.number().int().min(1).max(3650).nullish(),
  high: z.number().int().min(1).max(3650).nullish(),
  medium: z.number().int().min(1).max(3650).nullish(),
  low: z.number().int().min(1).max(3650).nullish(),
});
export type MergeSlaDays = z.infer<typeof mergeSlaDaysSchema>;

export const mergeSecuritySettingsSchema = z.object({
  /** Null while the workspace has not saved a policy: these are the defaults. */
  id: z.string().nullable(),
  prScans: z.boolean(),
  prFailSeverity: z.enum(MERGE_SEVERITIES),
  failOnError: z.boolean(),
  scanForkPullRequests: z.boolean(),
  ignoreDevDependenciesInPr: z.boolean(),
  allRepositories: z.boolean(),
  enabledKinds: z.array(z.enum(MERGE_FINDING_KINDS)),
  ignorePaths: z.array(z.string()),
  disabledRules: z.array(z.string()),
  licenceAllow: z.array(z.string()),
  licenceDeny: z.array(z.string()),
  licenceMode: z.enum(MERGE_LICENCE_MODES),
  autoIssueSeverity: z.enum(MERGE_SEVERITIES).nullable(),
  autoIssueTeamId: z.string().nullable(),
  slaDays: mergeSlaDaysSchema,
  storeSnippets: z.boolean(),
  updatedByUserId: z.string().nullable(),
  createdAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
  /** Whether the workspace's GitHub App installation has Checks: write; null without GitHub. */
  githubChecks: z.enum(['approved', 'missing']).nullable(),
});
export type MergeSecuritySettings = z.infer<typeof mergeSecuritySettingsSchema>;

const licenceId = z.string().regex(/^[A-Za-z0-9.+-]{1,64}$/, 'Use an SPDX licence id, such as MIT or Apache-2.0');
const glob = z.string().trim().min(1).max(200);

/** `PUT /security/settings`: any subset of the policy. */
export const updateMergeSecuritySettingsSchema = z
  .object({
    prScans: z.boolean(),
    prFailSeverity: z.enum(MERGE_SEVERITIES),
    failOnError: z.boolean(),
    scanForkPullRequests: z.boolean(),
    ignoreDevDependenciesInPr: z.boolean(),
    allRepositories: z.boolean(),
    enabledKinds: z.array(z.enum(MERGE_FINDING_KINDS)),
    ignorePaths: z.array(glob).max(100),
    disabledRules: z.array(glob).max(100),
    licenceAllow: z.array(licenceId).max(100),
    licenceDeny: z.array(licenceId).max(100),
    licenceMode: z.enum(MERGE_LICENCE_MODES),
    autoIssueSeverity: z.enum(MERGE_SEVERITIES).nullable(),
    autoIssueTeamId: z.string().min(1).nullable(),
    slaDays: mergeSlaDaysSchema,
    storeSnippets: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, nonEmptyPatch);
export type UpdateMergeSecuritySettingsInput = z.input<typeof updateMergeSecuritySettingsSchema>;

// ---------------------------------------------------------------------------
// Repository fields
// ---------------------------------------------------------------------------

/** `POST /repositories/:id/scans` answers with the queued scan. */
export type StartMergeScanResult = MergeScan;

/** Error codes the security routes answer with (`error.code`). */
export const MERGE_SECURITY_ERROR_CODES = [
  'SCAN_RATE_LIMITED',
  'SCANNING_OFF',
  'SCANNING_UNAVAILABLE',
  'SECURITY_REPOSITORY_LIMIT',
  'AI_UNAVAILABLE',
] as const;
export type MergeSecurityErrorCode = (typeof MERGE_SECURITY_ERROR_CODES)[number];
