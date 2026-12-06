import { describe, expect, it } from 'vitest';
import {
  bulkMergeFindingsSchema,
  isSeverityAtLeast,
  mergeSecuritySettingsSchema,
  mergeIntroducedFindingSchema,
  updateMergeFindingSchema,
  updateMergeSecuritySettingsSchema,
} from './weldmerge-security';

describe('updateMergeFindingSchema', () => {
  it('needs a resolution to dismiss', () => {
    expect(updateMergeFindingSchema.safeParse({ status: 'dismissed' }).success).toBe(false);
    expect(updateMergeFindingSchema.safeParse({ status: 'dismissed', resolution: 'false_positive' }).success).toBe(true);
  });

  it('reopens without one, and refuses setting fixed or an empty patch', () => {
    expect(updateMergeFindingSchema.safeParse({ status: 'open' }).success).toBe(true);
    expect(updateMergeFindingSchema.safeParse({ status: 'fixed' }).success).toBe(false);
    expect(updateMergeFindingSchema.safeParse({}).success).toBe(false);
  });

  it('caps the note at 2000 characters', () => {
    const base = { status: 'dismissed', resolution: 'wont_fix' } as const;
    expect(updateMergeFindingSchema.safeParse({ ...base, note: 'x'.repeat(2000) }).success).toBe(true);
    expect(updateMergeFindingSchema.safeParse({ ...base, note: 'x'.repeat(2001) }).success).toBe(false);
  });
});

describe('bulkMergeFindingsSchema', () => {
  it('takes 1 to 500 ids and needs a resolution to dismiss', () => {
    expect(bulkMergeFindingsSchema.safeParse({ ids: [], action: 'reopen' }).success).toBe(false);
    expect(bulkMergeFindingsSchema.safeParse({ ids: ['a'], action: 'dismiss' }).success).toBe(false);
    expect(bulkMergeFindingsSchema.safeParse({ ids: ['a'], action: 'dismiss', resolution: 'revoked' }).success).toBe(true);
    expect(bulkMergeFindingsSchema.safeParse({ ids: Array.from({ length: 501 }, (_, i) => `f${i}`), action: 'reopen' }).success).toBe(false);
  });
});

describe('updateMergeSecuritySettingsSchema', () => {
  it('accepts a subset and validates licence ids, globs and SLA days', () => {
    expect(updateMergeSecuritySettingsSchema.safeParse({ prScans: false }).success).toBe(true);
    expect(updateMergeSecuritySettingsSchema.safeParse({ licenceDeny: ['GPL-3.0-only', 'AGPL-3.0+'] }).success).toBe(true);
    expect(updateMergeSecuritySettingsSchema.safeParse({ licenceDeny: ['not a licence'] }).success).toBe(false);
    expect(updateMergeSecuritySettingsSchema.safeParse({ ignorePaths: ['x'.repeat(201)] }).success).toBe(false);
    expect(updateMergeSecuritySettingsSchema.safeParse({ slaDays: { critical: 0 } }).success).toBe(false);
    expect(updateMergeSecuritySettingsSchema.safeParse({ slaDays: { critical: 7, low: null } }).success).toBe(true);
    expect(updateMergeSecuritySettingsSchema.safeParse({}).success).toBe(false);
  });
});

describe('response schemas', () => {
  it('reads the default settings of a workspace without a saved policy', () => {
    const parsed = mergeSecuritySettingsSchema.parse({
      id: null,
      prScans: true,
      prFailSeverity: 'high',
      failOnError: false,
      scanForkPullRequests: true,
      ignoreDevDependenciesInPr: false,
      allRepositories: false,
      enabledKinds: ['dependency', 'secret'],
      ignorePaths: [],
      disabledRules: [],
      licenceAllow: [],
      licenceDeny: [],
      licenceMode: 'report',
      autoIssueSeverity: null,
      autoIssueTeamId: null,
      slaDays: { critical: 7, high: 30, medium: 90 },
      storeSnippets: true,
      updatedByUserId: null,
      createdAt: null,
      updatedAt: null,
      githubChecks: 'missing',
    });
    expect(parsed.githubChecks).toBe('missing');
  });

  it('reads an introduced finding with only the required fields', () => {
    const item = mergeIntroducedFindingSchema.parse({
      kind: 'dependency',
      severity: 'critical',
      fingerprint: 'f',
      ruleId: 'GHSA-1',
      title: 'Bad',
    });
    expect(item.knownExploited).toBeUndefined();
  });
});

describe('isSeverityAtLeast', () => {
  it('orders critical above unknown', () => {
    expect(isSeverityAtLeast('critical', 'high')).toBe(true);
    expect(isSeverityAtLeast('medium', 'high')).toBe(false);
    expect(isSeverityAtLeast('unknown', 'low')).toBe(false);
  });
});
