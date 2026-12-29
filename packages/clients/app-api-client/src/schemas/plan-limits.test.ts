/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { planAllowancesSchema, planLimitsSchema, planMeterUsageSchema, usageLimitReachedSchema } from './plan-limits';

describe('planLimitsSchema', () => {
  it('accepts every limits object the EU pricing script writes', () => {
    const script = readFileSync(
      new URL('../../../../../scripts/pricing/2026-12-eu-plan-limits.sql', import.meta.url),
      'utf8',
    );
    const rows = [...script.matchAll(/'(\{[^']+\})'::jsonb/g)].map((match) => JSON.parse(match[1] ?? '') as unknown);
    expect(rows).toHaveLength(4);
    for (const row of rows) expect(planLimitsSchema.strict().safeParse(row).error).toBeUndefined();
  });

  it('accepts every analytics object the EU analytics script writes', () => {
    const script = readFileSync(
      new URL('../../../../../scripts/pricing/2026-12-eu-analytics.sql', import.meta.url),
      'utf8',
    );
    const rows = [...script.matchAll(/'(\{[^']+\})'::jsonb/g)].map((match) => JSON.parse(match[1] ?? '') as unknown);
    expect(rows).toHaveLength(4);
    for (const row of rows) {
      expect(planLimitsSchema.strict().safeParse({ analytics: row }).error).toBeUndefined();
    }
  });

  it('accepts the apps the EU packages script writes, each app once', () => {
    const script = readFileSync(
      new URL('../../../../../scripts/pricing/2026-12-eu-plan-packages.sql', import.meta.url),
      'utf8',
    );
    const lists = [...script.matchAll(/'(\[[^']+\])'::jsonb/g)].map((match) => JSON.parse(match[1] ?? '') as string[]);
    expect(lists.map((list) => list.length)).toEqual([14, 8, 7]);
    const apps = lists.flat();
    expect(new Set(apps).size).toBe(apps.length);
    expect(planLimitsSchema.strict().safeParse({ apps }).error).toBeUndefined();
  });

  it('refuses an analytics key it does not know', () => {
    expect(planLimitsSchema.safeParse({ analytics: { charts: true } }).success).toBe(false);
    expect(planLimitsSchema.safeParse({ analytics: { historyMonths: -1 } }).success).toBe(false);
  });

  it('accepts every meters object the EU meters script writes', () => {
    const script = readFileSync(new URL('../../../../../scripts/pricing/2026-12-eu-meters.sql', import.meta.url), 'utf8');
    const rows = [...script.matchAll(/'(\{[^']+\})'::jsonb/g)].map((match) => JSON.parse(match[1] ?? '') as unknown);
    expect(rows).toHaveLength(4);
    for (const row of rows) {
      const parsed = planLimitsSchema.strict().safeParse({ meters: row });
      expect(parsed.error).toBeUndefined();
      expect(Object.keys(parsed.data?.meters ?? {}).sort()).toEqual([
        'campaign_emails',
        'emails',
        'form_responses',
        'sign_requests',
        'workflow_runs',
      ]);
    }
  });

  it.each([
    ['counts', '2026-12-eu-counts.sql'],
    ['historyDays', '2026-12-eu-history.sql'],
  ])('accepts every %s object its EU script writes', (key, file) => {
    const script = readFileSync(new URL(`../../../../../scripts/pricing/${file}`, import.meta.url), 'utf8');
    const rows = [...script.matchAll(/'(\{[^']+\})'::jsonb/g)].map((match) => JSON.parse(match[1] ?? '') as object);
    expect(rows).toHaveLength(4);
    for (const row of rows) {
      expect(planLimitsSchema.strict().safeParse({ [key]: row }).error).toBeUndefined();
      expect(Object.keys(row)).toEqual(Object.keys(rows[0] ?? {}));
    }
  });

  it('takes meters per seat or per workspace, and null as unlimited', () => {
    const parsed = planLimitsSchema.parse({
      meters: {
        workflow_runs: { perSeat: 1000, block: 100, tokensPerBlock: 20 },
        campaign_emails: { perWorkspace: 5000, block: 1000, tokensPerBlock: 100 },
        sign_requests: null,
      },
      counts: { dns_zones: 10, help_centers: null },
      apiRequestsPerMinute: null,
    });
    expect(parsed.meters?.sign_requests).toBeNull();
    expect(parsed.counts?.help_centers).toBeNull();
  });

  it('refuses a meter with both or neither allowance, and unknown keys', () => {
    const both = { meters: { emails: { perSeat: 1, perWorkspace: 1, block: 1, tokensPerBlock: 1 } } };
    const neither = { meters: { emails: { block: 1, tokensPerBlock: 1 } } };
    expect(planLimitsSchema.safeParse(both).success).toBe(false);
    expect(planLimitsSchema.safeParse(neither).success).toBe(false);
    expect(planLimitsSchema.safeParse({ counts: { spaceships: 1 } }).success).toBe(false);
    expect(planLimitsSchema.safeParse({ pastAllowance: 'overdraft' }).success).toBe(false);
    expect(planLimitsSchema.safeParse({ storefrontFeeBasisPoints: 10_001 }).success).toBe(false);
  });
});

describe('planAllowancesSchema', () => {
  it("takes a trial's storage as a whole number of GB", () => {
    expect(planLimitsSchema.safeParse({ fileStorageGbPerSeat: 250, trialFileStorageGb: 50 }).success).toBe(true);
    expect(planLimitsSchema.safeParse({ trialFileStorageGb: null }).success).toBe(false);
  });

  it('accepts what GET /api/billing/limits answers', () => {
    const answer = {
      seats: 3,
      includedTokensPerSeat: 200,
      includedTokens: 600,
      pastAllowance: 'spend',
      apiRequestsPerMinute: 300,
      storefrontFeeBasisPoints: 100,
      fileStorageGbPerSeat: null,
      fileStorageGb: null,
      meters: [
        { meter: 'workflow_runs', perSeat: 1000, perWorkspace: null, allowance: 3000, block: 100, tokensPerBlock: 20 },
      ],
      counts: [{ count: 'dns_zones', limit: 10 }],
      analytics: { historyMonths: 12, reportBuilder: false, scheduledReports: false, exports: false },
    };
    expect(planAllowancesSchema.safeParse(answer).success).toBe(true);
    expect(
      planAllowancesSchema.safeParse({ ...answer, analytics: { ...answer.analytics, historyMonths: null } }).success,
    ).toBe(true);
  });
});

describe('planMeterUsageSchema', () => {
  it('accepts a meter row of GET /api/billing/limits, with null as unlimited', () => {
    const limited = { meter: 'sign_requests', used: 12, allowance: 10, blocksCharged: 2, tokensCharged: 100, mode: 'enforce' };
    const unlimited = { ...limited, allowance: null, blocksCharged: 0, tokensCharged: 0, mode: 'shadow' };
    expect(planMeterUsageSchema.safeParse(limited).success).toBe(true);
    expect(planMeterUsageSchema.safeParse(unlimited).success).toBe(true);
    expect(planMeterUsageSchema.safeParse({ ...limited, mode: 'live' }).success).toBe(false);
  });
});

describe('usageLimitReachedSchema', () => {
  it('reads the details of a 402 USAGE_LIMIT_REACHED', () => {
    const details = {
      meter: 'form_responses',
      used: 100,
      allowance: 100,
      reason: 'plan_stops',
      period: '2026-12',
      resetsAt: '2027-01-01T00:00:00.000Z',
      topUp: false,
      upgrade: true,
    };
    expect(usageLimitReachedSchema.parse(details).upgrade).toBe(true);
    expect(usageLimitReachedSchema.safeParse({ ...details, reason: 'overdraft' }).success).toBe(false);
  });
});
