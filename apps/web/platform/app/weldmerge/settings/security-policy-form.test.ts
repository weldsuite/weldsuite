import { describe, expect, it } from 'vitest';
import type { MergeSecuritySettings } from '@weldsuite/app-api-client/schemas/weldmerge-security';
import {
  AUTO_ISSUE_OFF,
  formToInput,
  parseLines,
  policyFormSchema,
  settingsToForm,
  type PolicyFormValues,
} from './security-policy-form';

const messages = { tooManyItems: 'too many', itemTooLong: 'too long', invalidLicence: '{id} is invalid' };

const settings = {
  prScans: true,
  prFailSeverity: 'high',
  failOnError: false,
  scanForkPullRequests: false,
  ignoreDevDependenciesInPr: true,
  allRepositories: false,
  enabledKinds: ['dependency', 'secret'],
  ignorePaths: ['vendor/**'],
  disabledRules: [],
  licenceAllow: ['MIT'],
  licenceDeny: ['AGPL-3.0-only'],
  licenceMode: 'report',
  autoIssueSeverity: null,
  autoIssueTeamId: null,
  slaDays: { critical: 7, high: 30, medium: null, low: null },
  storeSnippets: true,
  githubChecks: 'ok',
  updatedAt: '2026-12-01T00:00:00.000Z',
} as unknown as MergeSecuritySettings;

describe('parseLines', () => {
  it('trims, drops blanks and repeats and keeps order', () => {
    expect(parseLines(' a \r\n\r\nb\na\n  ')).toEqual(['a', 'b']);
  });
});

describe('settings and form', () => {
  it('turns lists into lines and nulls into the empty choices', () => {
    const form = settingsToForm(settings);
    expect(form.ignorePaths).toBe('vendor/**');
    expect(form.autoIssueSeverity).toBe(AUTO_ISSUE_OFF);
    expect(form.autoIssueTeamId).toBe('');
    expect(form.sla).toEqual({ critical: 7, high: 30, medium: undefined, low: undefined });
  });

  it('round-trips into the whole policy, clearing what the form cleared', () => {
    const form: PolicyFormValues = {
      ...settingsToForm(settings),
      sla: { critical: 5, high: undefined, medium: undefined, low: undefined },
      ignorePaths: 'a\nb',
    };
    const input = formToInput(form);
    expect(input.ignorePaths).toEqual(['a', 'b']);
    expect(input.slaDays).toEqual({ critical: 5, high: null, medium: null, low: null });
    expect(input.autoIssueSeverity).toBeNull();
    expect(input.autoIssueTeamId).toBeNull();
  });
});

describe('policyFormSchema', () => {
  const schema = policyFormSchema(messages);
  const base = settingsToForm(settings);

  it('accepts the saved policy', () => {
    expect(schema.safeParse(base).success).toBe(true);
  });

  it('rejects a licence that is not an SPDX id, naming it', () => {
    const result = schema.safeParse({ ...base, licenceAllow: 'MIT\nnot valid!' });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.message).toBe('not valid! is invalid');
  });

  it('rejects more than 100 entries and entries over 200 characters', () => {
    const many = Array.from({ length: 101 }, (_, i) => `p${i}`).join('\n');
    expect(schema.safeParse({ ...base, ignorePaths: many }).success).toBe(false);
    expect(schema.safeParse({ ...base, disabledRules: 'x'.repeat(201) }).success).toBe(false);
  });

  it('keeps deadlines between 1 and 3650 days', () => {
    expect(schema.safeParse({ ...base, sla: { ...base.sla, critical: 0 } }).success).toBe(false);
    expect(schema.safeParse({ ...base, sla: { ...base.sla, critical: 3651 } }).success).toBe(false);
    expect(schema.safeParse({ ...base, sla: { ...base.sla, critical: 3650 } }).success).toBe(true);
  });
});
