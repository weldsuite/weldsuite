-- ============================================================================
-- WeldPhotos in every business plan: Starter, Business and Business+
-- ============================================================================
-- Run ONCE against the EU edition's MASTER database (`weldsuite_master` on the
-- CNPG cluster `master`, namespace `postgres`). Safe to run again.
-- It commits by itself when the check holds, and changes nothing when it fails.
--
-- What it does: adds `weldphotos` to the apps a plan row lists
-- (`features.limits.apps`). `2026-12-eu-plan-packages.sql` wrote those lists
-- before WeldPhotos existed, so the plans left it out. A row without a list has
-- every app and stays as it is: Free, Enterprise, and all of them while the
-- packages script has not run. That script now lists WeldPhotos itself, so the
-- order of the two doesn't matter. The plans for private people are not
-- touched.
--
-- EU (from a machine that reaches the cluster):
--   POD=$(kubectl -n postgres get pod -l cnpg.io/cluster=master,cnpg.io/instanceRole=primary -o name)
--   Dry run (the same, but it rolls back):
--   sed 's/^COMMIT;.*/ROLLBACK;/' scripts/pricing/2026-12-eu-weldphotos.sql | kubectl -n postgres exec -i "$POD" -c postgres -- psql -v ON_ERROR_STOP=1 -d weldsuite_master
--   For real:
--   kubectl -n postgres exec -i "$POD" -c postgres -- psql -v ON_ERROR_STOP=1 -d weldsuite_master < scripts/pricing/2026-12-eu-weldphotos.sql
-- ============================================================================

BEGIN;

-- What is there now, for the record and a rollback.
SELECT slug, name, is_active, features #> '{limits,apps}' AS apps
  FROM plans WHERE deleted_at IS NULL ORDER BY sort_order;

UPDATE plans SET
  features   = jsonb_set(
                 features,
                 '{limits,apps}',
                 (features #> '{limits,apps}') || '["weldphotos"]'::jsonb
               ),
  updated_at = now()
WHERE slug IN ('starter', 'business', 'business-plus')
  AND deleted_at IS NULL
  AND jsonb_typeof(features #> '{limits,apps}') = 'array'
  AND NOT ((features #> '{limits,apps}') ? 'weldphotos');

-- Every business plan now lists WeldPhotos, or lists nothing and has every app.
DO $$
DECLARE
  wrong text;
BEGIN
  SELECT string_agg(slug, ', ') INTO wrong
    FROM plans
   WHERE slug IN ('starter', 'business', 'business-plus')
     AND deleted_at IS NULL
     AND features #> '{limits,apps}' IS NOT NULL
     AND NOT ((features #> '{limits,apps}') ? 'weldphotos');
  IF wrong IS NOT NULL THEN
    RAISE EXCEPTION 'Without WeldPhotos: %. Nothing was changed.', wrong;
  END IF;
  IF (SELECT count(*) FROM plans
       WHERE slug IN ('starter', 'business') AND deleted_at IS NULL) <> 2 THEN
    RAISE EXCEPTION 'Starter or Business is missing. Nothing was changed.';
  END IF;
END $$;

SELECT slug, name, is_active,
       jsonb_array_length(features #> '{limits,apps}') AS apps,
       (features #> '{limits,apps}') ? 'weldphotos' AS weldphotos
  FROM plans WHERE deleted_at IS NULL ORDER BY sort_order;

COMMIT;
