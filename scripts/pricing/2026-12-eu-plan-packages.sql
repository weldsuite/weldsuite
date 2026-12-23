-- ============================================================================
-- The packages of the pricing page on the EU plan rows: the apps per plan,
-- Business's 50 users, SSO on Enterprise, and the Business+ plan
-- ============================================================================
-- Run ONCE against the EU edition's MASTER database (`weldsuite_master` on the
-- CNPG cluster `master`, namespace `postgres`), AFTER
--   1. the release that reads `features.limits.apps` is live, and
--   2. the workspaces that were on a paid plan before it keep their apps:
--      `weldsuite admin access keep-installed <workspace> --reason "..." --as <staff email>`
--      for each (see README.md).
-- Wrapped in a transaction; review the verification output before it commits.
-- Safe to run again: it sets the same values.
--
-- Free lists no apps, so its workspaces keep every app. Enterprise lists none
-- either: every app, WeldSocial, WeldAds and WeldData included.
-- An active row is on sale at once, so Business+ is the last step.
--
-- EU (from a machine that reaches the cluster):
--   POD=$(kubectl -n postgres get pod -l cnpg.io/cluster=master,cnpg.io/instanceRole=primary -o name)
--   kubectl -n postgres exec -i "$POD" -c postgres -- psql -v ON_ERROR_STOP=1 -d weldsuite_master < scripts/pricing/2026-12-eu-plan-packages.sql
-- ============================================================================

BEGIN;

-- 0) What is there now, for the record.
SELECT slug, name, price_monthly, price_yearly, max_users, sort_order,
       features -> 'sso' AS sso, features -> 'limits' AS limits
  FROM plans WHERE deleted_at IS NULL ORDER BY sort_order;

CREATE TEMP TABLE package_apps ON COMMIT DROP AS
SELECT * FROM (VALUES
  ('starter', 1, '["weldmail","weldcalendar","weldchat","weldmeet","welddrive","welddocs","weldsheets","weldslides","weldboard","weldforms","weldknow","weldhost","weldagent"]'::jsonb),
  ('business', 2, '["weldcrm","weldflow","welddesk","weldconnect","weldcall","weldbound","weldpass","weldmerge"]'::jsonb),
  ('business-plus', 3, '["weldbooks","weldhr","weldcommerce","weldstash","weldsign","weldinsights","weldpanel"]'::jsonb)
) AS v(slug, step, adds);

-- Each plan has its own apps and those of the plans below it.
CREATE TEMP TABLE package_lists ON COMMIT DROP AS
SELECT p.slug, jsonb_agg(app.code ORDER BY below.step, app.position) AS apps
  FROM package_apps p
  JOIN package_apps below ON below.step <= p.step
 CROSS JOIN LATERAL jsonb_array_elements_text(below.adds) WITH ORDINALITY AS app(code, position)
 GROUP BY p.slug;

-- 1) The apps of Starter and Business.
UPDATE plans AS p SET
  features   = jsonb_set(
                 coalesce(p.features, '{}'::jsonb),
                 '{limits}',
                 coalesce(p.features -> 'limits', '{}'::jsonb) || jsonb_build_object('apps', l.apps)
               ),
  updated_at = now()
FROM package_lists AS l
WHERE p.slug = l.slug
  AND p.slug IN ('starter', 'business')
  AND p.deleted_at IS NULL;

-- 2) Business is for up to 50 users.
UPDATE plans SET max_users = 50, updated_at = now()
WHERE slug = 'business' AND deleted_at IS NULL;

-- 3) Enterprise includes SSO, and goes after Business+.
UPDATE plans SET
  features   = coalesce(features, '{}'::jsonb) || '{"sso": true}'::jsonb,
  sort_order = 4,
  updated_at = now()
WHERE slug = 'enterprise' AND deleted_at IS NULL;

-- 4) Business+: on sale from the commit on. Its API rate limit (2,500 a
--    minute, between Business and Enterprise) and storefront fee (Business's
--    0.5%) are not on the pricing page.
INSERT INTO plans (id, name, slug, description, price_monthly, price_yearly, currency,
                   included_users, max_users, monthly_credits, features, sort_order,
                   is_active, is_default)
SELECT 'plan_business_plus', 'Business+', 'business-plus', 'Run the whole company', 55, 528, 'EUR',
       0, NULL, 0,
       jsonb_build_object(
         'sso', true,
         'limits', (coalesce(business.features -> 'limits', '{}'::jsonb) || jsonb_build_object(
           'includedTokensPerSeat', 1000,
           'pastAllowance', 'spend',
           'apiRequestsPerMinute', 2500,
           'storefrontFeeBasisPoints', 50,
           'apps', l.apps
         ))
       ),
       3, true, false
  FROM plans AS business, package_lists AS l
 WHERE business.slug = 'business' AND business.deleted_at IS NULL
   AND l.slug = 'business-plus'
   AND NOT EXISTS (SELECT 1 FROM plans WHERE slug = 'business-plus');

-- 5) Verify before COMMIT: read-only. Expect Starter 13 apps and 10 users,
--    Business 21 and 50, Business+ 28 and no maximum, Enterprise no list; SSO
--    on Business+ and Enterprise only.
SELECT slug, name, price_monthly, price_yearly, max_users, sort_order, is_active,
       features -> 'sso' AS sso,
       jsonb_array_length(features #> '{limits,apps}') AS apps,
       features #> '{limits,includedTokensPerSeat}' AS credits
  FROM plans WHERE deleted_at IS NULL ORDER BY sort_order;

COMMIT;
