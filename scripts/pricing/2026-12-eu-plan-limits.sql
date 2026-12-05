-- ============================================================================
-- The plan catalogue on the EU plan rows (ADR BILL-017)
-- ============================================================================
-- Run ONCE against the EU edition's MASTER database (`weldsuite_master` on the
-- CNPG cluster `master`, namespace `postgres`). Wrapped in a transaction;
-- review the verification output before it commits. Safe to run again: it
-- sets the same values.
--
-- What it does: writes the `limits` object inside `plans.features` on the
-- Free, Starter, Business and Enterprise rows. The keys are those of
-- `@weldsuite/app-api-client/schemas/plan-limits` (exported to
-- `rust/catalogs/plan-limits.json`), read by
-- `rust/crates/core-domain/src/plan_catalogue.rs`; a key it doesn't know is
-- logged and ignored. Other keys in `features` (and in `limits`) are kept.
--
-- The numbers are the pricing sheet's Plans tab (2026-12-05):
--   includedTokensPerSeat     Free 100, Starter 200, Business 500, Enterprise 1,000
--   pastAllowance             Free stops at an allowance; paid plans spend tokens
--   storefrontFeeBasisPoints  2% Free, 1% Starter, 0.5% Business; Enterprise is
--                             per contract and starts at Business's 0.5%
--   apiRequestsPerMinute      60 / 300 / 1,000 / 5,000 (ADR API-019's proposal)
-- The sheet's Usage pricing and Limits tabs (meters and counts) come with the
-- phases that enforce them; until a row states them they are unlimited on a
-- paid plan and Free's on an unpaid one.
--
-- Nothing charges by `includedTokensPerSeat` or `storefrontFeeBasisPoints`
-- yet (plan phases 2 and 4); `GET /api/billing/limits` shows them as
-- `allowances`. `apiRequestsPerMinute` is the API and MCP rate limit
-- (ADR API-019).
--
-- EU (from a machine that reaches the cluster):
--   POD=$(kubectl -n postgres get pod -l cnpg.io/cluster=master,cnpg.io/instanceRole=primary -o name)
--   kubectl -n postgres exec -i "$POD" -c postgres -- psql -v ON_ERROR_STOP=1 -d weldsuite_master < scripts/pricing/2026-12-eu-plan-limits.sql
-- ============================================================================

BEGIN;

-- 0) What is there now, for the record.
SELECT slug, name, features -> 'limits' AS limits, is_active, deleted_at
  FROM plans ORDER BY sort_order ASC;

-- 1) The limits per plan, merged over what a row already has.
UPDATE plans AS p SET
  features   = jsonb_set(
                 coalesce(p.features, '{}'::jsonb),
                 '{limits}',
                 coalesce(p.features -> 'limits', '{}'::jsonb) || v.limits
               ),
  updated_at = now()
FROM (VALUES
  ('free',       '{"includedTokensPerSeat": 100, "pastAllowance": "stop", "apiRequestsPerMinute": 60, "storefrontFeeBasisPoints": 200}'::jsonb),
  ('starter',    '{"includedTokensPerSeat": 200, "pastAllowance": "spend", "apiRequestsPerMinute": 300, "storefrontFeeBasisPoints": 100}'::jsonb),
  ('business',   '{"includedTokensPerSeat": 500, "pastAllowance": "spend", "apiRequestsPerMinute": 1000, "storefrontFeeBasisPoints": 50}'::jsonb),
  ('enterprise', '{"includedTokensPerSeat": 1000, "pastAllowance": "spend", "apiRequestsPerMinute": 5000, "storefrontFeeBasisPoints": 50}'::jsonb)
) AS v(slug, limits)
WHERE p.slug = v.slug
  AND p.deleted_at IS NULL;

-- 2) Verify before COMMIT: read-only. Expect the four EU rows with their
--    limits; a slug this master doesn't have is simply not touched.
SELECT slug, name, features -> 'limits' AS limits
  FROM plans WHERE deleted_at IS NULL ORDER BY sort_order;

COMMIT;
