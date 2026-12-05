/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { planAllowancesSchema, planLimitsSchema } from './plan-limits';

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
    };
    expect(planAllowancesSchema.safeParse(answer).success).toBe(true);
  });
});
