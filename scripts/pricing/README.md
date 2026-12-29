# Pricing rollouts

Scripts that move the platform's `plans` catalog in step with the marketing site
(www.weldsuite.eu/pricing). The rollouts, newest first.

The EU edition has its own master database: `eu-free-plan.sql` sets Free to
2 members there (adding the row if it is missing) and moves the workspaces
made without a plan onto it. How to run it is in the file's header. Don't run
it again: where plans are billed (`BILLING_PROVIDER=mollie`), a workspace with
no plan is now a new one that has yet to start its trial (ADR BILL-020), and
the script would put it on Free.

New workspaces on the hosted install no longer get Free. They start with a
14-day trial of Starter, Business or Business+, and a card is required to start it
(`rust/modules/core-billing/src/trial.rs`). Workspaces already on Free keep
it. Self-hosted installs without plan billing still put new workspaces on
Free.

## Run order — storage limits and extra storage (2026-12, EU)

Starter, Business and Business+ get the storage the pricing page states (250
GB, 1 TB and 1 TB per user, shared by the workspace), and sell more: 100 GB for
€5 or 500 GB for €20 a month, before VAT, on the plan's bill. No row stated a
limit, so nothing was limited.

1. **Deploy the code.** Merging to `main` does that on EU.
2. **Check that nobody is over.** There is no counting-only mode: a workspace
   over its limit can't add files from the moment the script runs. In a server
   pod (it only reads; `OVER` marks who would be stopped):

   ```bash
   weldsuite admin storage used --gb-per-seat starter=250,business=1024,business-plus=1024
   ```

3. **Run `2026-12-eu-storage.sql`** against the EU master (commands in its
   header; dry run first, and keep its output).

**Stop the sale.** Set each extra's `max` to 0: what runs keeps running and is
billed. Removing `extras` from a row takes bought storage away.

**Rollback of the limit.** Everything fits again:

```sql
UPDATE plans SET features = features #- '{limits,fileStorageGbPerSeat}', updated_at = now()
 WHERE slug IN ('starter', 'business', 'business-plus');
```

## Run order — history limits (2026-12, EU)

How many days of the audit log, workflow runs, chat and document versions a
plan shows. No row states them yet, so everything shows.

1. **Deploy the code.** Merging to `main` does that on EU.
2. **Tell the workspaces it concerns first.** There is no counting-only mode:
   lists and searches get shorter within a minute of the script, and the
   screens don't say yet that older history exists.
3. **Run `2026-12-eu-history.sql`** against the EU master (commands in its
   header; keep its output, which has the old limits). Business+ isn't on the
   pricing sheet, so the script leaves its row alone.

**Rollback.** Nothing was deleted, so this shows it all again:

```sql
UPDATE plans SET features = features #- '{limits,historyDays}', updated_at = now()
 WHERE slug IN ('free', 'starter', 'business', 'enterprise');
```

## Run order — count limits (2026-12, EU)

How many email domains, shared mailboxes, DNS zones, active workflows, social
profiles, warehouses, online stores, companies and bank connections a plan
includes. No row states them yet, so nothing is limited.

1. **Deploy the code.** Merging to `main` does that on EU.
2. **Decide on Business+.** It isn't on the pricing sheet, so the script
   leaves its row alone and it stays unlimited.
3. **Run `2026-12-eu-counts.sql`** against the EU master (commands in its
   header; keep its output, which has the old limits). Nothing is refused yet:
   a request over a limit is logged ("[plan-counts] shadow: would have refused
   one more") and let through.
4. **Read the logs for a few weeks**, then enforce: set
   `config.billing.countsEnforce` to `true`, or to the counts to start with. A
   workspace over a limit keeps what it has and adds nothing.

**Rollback.** Empty `countsEnforce`; nothing is refused any more.

## Run order — WeldPhotos in the business plans (2026-12, EU)

WeldPhotos came after the packages, so no plan row lists it and a workspace on
Starter, Business or Business+ sees it as not in its plan. Starter gets it, and
with it Business and Business+; Enterprise has every app.

1. **Run `2026-12-eu-weldphotos.sql`** against the EU master (commands in its
   header; dry run first, and keep its output, which has the old lists). It
   needs no release: WeldPhotos is live. A running server picks it up within 15
   seconds. While no row lists apps, it changes nothing.

**Rollback.** WeldPhotos locks again for these plans; photos and albums stay.

```sql
UPDATE plans SET features = jsonb_set(features, '{limits,apps}', (features #> '{limits,apps}') - 'weldphotos'), updated_at = now()
 WHERE slug IN ('starter', 'business', 'business-plus') AND features #> '{limits,apps}' IS NOT NULL;
```

## Run order — Business at €40 (2026-12, EU)

Business goes from €39 to €40 per user per month, and from €372 to €384 per
user per year (€32 a month). Starter, Business+ and Enterprise don't change.

1. **Run `2026-12-eu-business-price.sql`** against the EU master (commands in
   its header; dry run first, and keep its output, which has the old prices).
   Checkout uses the new price at once. Running subscriptions and trials keep
   the seat price they started at, until their plan or billing cycle changes.
2. **Merge the marketing site's change**: its fallback prices and the blog
   posts that name the price. The pricing page itself reads the plan row.

**Rollback.** Put `price_monthly` and `price_yearly` of Business back from the
dry run's output.

## Run order — packages with their own apps (2026-12, EU)

Starter, Business and Business+ each include a set of apps, as on the pricing
page. A plan row lists them in `features.limits.apps`; a row without the key
has every app (Free and Enterprise). An app outside the plan can't be
installed and its API answers `403 APP_NOT_IN_PLAN`; its data stays. A
workspace's exceptions are its approved rows in `workspace_app_access`.

1. **Deploy the code.** Merging to `main` does that on EU: production follows
   within the hour. No row lists apps yet, so nothing changes.
2. **Let the workspaces that bought a plan before the packages keep what they
   have installed.** The dry run of step 3 lists every workspace on Starter
   and Business with its approved apps. For each that should keep its apps:
   `weldsuite admin access keep-installed <workspace> --reason "Apps installed
   before the packages" --as <staff email>` (try `--dry-run` first).
   Workspaces on Free need nothing until they pick a plan: the plan change
   then names the apps that lock.
3. **Run `2026-12-eu-plan-packages.sql`** against the EU master, after
   `2026-12-eu-plan-limits.sql`, `2026-12-eu-meters.sql` and
   `2026-12-eu-analytics.sql` (Business+ starts from Business's limits). Its
   header has the commands: first the dry run, and keep its output, which has
   the old values. It stops and changes nothing when a plan isn't as
   expected. It puts Business+ on sale when it commits.

4. **Run `2026-12-eu-remove-branding.sql`** (commands in its header): Business+
   and Enterprise may remove WeldSuite's branding from the helpdesk widget and
   from forms.

**Rollback.** Take the lists away and Business+ off sale; every workspace has
every app again within 15 seconds, nothing was uninstalled. A workspace that
bought Business+ keeps it. Put `max_users` of Business back by hand from the
dry run's output if it has to change too.

```sql
BEGIN;
UPDATE plans SET features = features #- '{limits,apps}', updated_at = now()
 WHERE slug IN ('starter', 'business', 'business-plus');
UPDATE plans SET is_active = false, updated_at = now() WHERE slug = 'business-plus';
COMMIT;
```

Running the script again undoes the rollback for Starter and Business only:
set `is_active` and `limits.apps` of Business+ by hand first, or it stops.

A running server picks the change up within 5 minutes: until then a workspace
it has in its cache keeps every app. Once a workspace is limited to its plan's
apps, it is read again every 15 seconds, so an upgrade opens its new apps soon.

## Run order — app analytics (2026-12, EU)

Every app's Analytics overview is on every plan (ADR EVT-023). What a plan
adds is in `limits.analytics`: how many months of history a query reads (12
on Free and Starter, all of it on Business and Enterprise) and the report
builder, scheduled reports and exports (Business and up). The plan catalogue
reads it (`rust/crates/core-domain/src/plan_catalogue.rs`) and
`GET /api/billing/limits` answers it.

1. **Deploy the code.** Nothing reads history yet and nothing refuses on
   these keys, so the order doesn't matter to customers.
2. **Run `2026-12-eu-analytics.sql`** against the EU master, after
   `2026-12-eu-plan-limits.sql` (command in its header). Until it runs, a
   paid row that says nothing has all of it, Starter included.

## Run order — usage meters (2026-12, EU)

The meter engine (`rust/crates/core-domain/src/meters.rs`) counts workflow
runs (CRM sequence runs included), signature requests, emails WeldSuite
delivers and form responses per workspace and month, in the master table
`usage_meters`. Settings → Billing shows each meter's use.

1. **Deploy the code.** Every meter starts in shadow mode: it counts and logs
   what it would charge or refuse, and does neither. WeldForms keeps its old
   behaviour on Free (stop at 100 responses a month); paid plans, where
   WeldForms used to stop at its quota, only count until the meter is
   enforced. Counting starts at 0 in the month of the deploy.
2. **Run `2026-12-eu-meters.sql`** against the EU master, after
   `2026-12-eu-plan-limits.sql` (command in its header). It writes the
   pricing sheet's allowances into `limits.meters` on the four plan rows.
3. **Enforce a meter** once its numbers have been watched for a while and
   customers have been told: list it in `config.billing.metersEnforce` in
   the cluster's values (`METERS_ENFORCE`, e.g. `sign_requests,workflow_runs`,
   or `true` for all). Then past an allowance a paid plan prepays the next
   block from the wallet, Free stops, and billing owners get an email at 80%
   and 100%.

## Run order — SSO / SAML in Business (2026-11)

**Not on EU any more.** On EU, SSO comes with Business+ and Enterprise only
(see "packages with their own apps"); `2026-11-sso-in-business.sql` never ran
there and must not.

SSO used to be included in Enterprise only, with a €100/month add-on for
Business and Scale. It is now part of the plans named Business and up: on
Global Business, Scale and Enterprise; on the EU edition, which sells Global's
Business and Scale tiers as Starter and Business, Business and Enterprise
(Starter has none).

1. **Deploy the code.** Only copy changes: the plan cards, the comparison
   table and the pricing dialog list SSO / SAML under Business. Entitlement
   itself reads `plans.features.sso`, so nothing changes until step 2.
2. **Run `2026-11-sso-in-business.sql`** against the Global master and the EU
   master (commands in its header). It sets `features.sso = true` on
   `business`, `scale` and `enterprise` (the EU master has no `scale`, and
   its `starter` is left alone), and lists the add-ons still being charged.
3. **End those add-ons** in the admin console (Revoke SSO > Immediately). The
   plan keeps SSO on; without this the customer keeps paying €100/month for
   something the plan already includes.
4. **No Stripe change.** The add-on price stays for staff deals on plans
   without SSO; no paid plan on Global is left that can buy it.

## Current ladder (after `2026-09-free-plan.sql`)

| Slug         | Per-seat / mo | Seats        | Notes                                |
| ------------ | ------------- | ------------ | ------------------------------------ |
| `free`       | $0            | exactly 1    | the default plan where plans aren't billed |
| `business`   | $49           | 1–10         | above 10 seats, move to Scale        |
| `scale`      | $69           | 11+, unlimited | most popular                       |
| `enterprise` | custom        | custom       | book-a-demo                          |

This rollout made Free the way to try WeldSuite, with no trial. Since ADR
BILL-020 that holds only where plans aren't billed; on the hosted install a
new workspace starts with a card-required trial (see the top of this file).
See `2026-09-free-plan.sql` for the migration and the Clerk reconciliation it
cannot do in SQL.

> `free.max_users = 1` is load-bearing. `calculateEffectiveSeatLimit()` treats a
> plan with no hard cap and no per-user price as **unlimited**, so a Free row
> with `max_users` left NULL would hand out unlimited seats.

## Previous ladder (after `2026-07-premium-pricing.sql`)

Renamed the tiers and moved to premium pricing:

| Old (slug)            | New (slug)  | Per-seat / mo | Notes                          |
| --------------------- | ----------- | ------------- | ------------------------------ |
| `starter`             | `business`  | $49           | 3-seat min, up to 25 seats     |
| `pro`/`professional`  | `scale`     | $69           | unlimited seats, most popular  |
| `free`                | `free`      | $0            | closed to new signups, grandfathered |
| `enterprise`          | `enterprise`| custom        | book-a-demo                    |

The **code** changes (slug rename across auth, rate-limits, feature-flags, types,
billing UI, provisioning defaults) are already committed. The steps below apply
the parts that live outside the repo: the database, Stripe, and deploys.

## Run order — Free plan (2026-09)

1. **Deploy the code.** `onboard.ts` now puts new signups on `free` with
   `paidPlanRequired: false`, and the invite path refuses politely at the cap
   instead of returning a 500. Safe to deploy before the SQL: the plan lookup
   falls back to a null `planId` if the `free` row is not ready yet.

2. **Run the SQL** against the **master** DB:
   ```bash
   psql "$MASTER_DATABASE_URL" -f scripts/pricing/2026-09-free-plan.sql
   ```
   Reopens Free at one seat, caps Business at 10, and releases every
   never-converted workspace from the deletion policy. Admin-scheduled
   deletions (non-null `deletion_requested_by`) are deliberately left alone.
   Review the values and run the verification queries before `COMMIT`.

3. **Re-sync Clerk seat limits** for the workspaces step 2 moved to Free.
   Changing `plan_id` in SQL does not rewrite Clerk's
   `max_allowed_memberships` — only the app paths do. Call
   `syncClerkSeatLimit(CLERK_SECRET_KEY, clerkOrgId, 1)` for each. Until then
   those workspaces keep their old Clerk cap, which is permissive, not
   restrictive, so it is not urgent — but it means Free is unenforced for them.

4. **No Stripe sync needed.** Free has no Stripe price, and the Business/Scale
   per-seat amounts are unchanged.

## Run order — premium repricing (2026-07, already applied)

1. **Deploy the renamed code** (this branch). Nothing charges differently yet,    the plans rows still hold the old data.

2. **Run the SQL** against the **master** DB (holds `plans` + `workspaces`):
   ```bash
   psql "$MASTER_DATABASE_URL" -f scripts/pricing/2026-07-premium-pricing.sql
   ```
   Renames the `tenant_tier` enum values and updates the `plans` rows
   (slug/name/price_per_user/seat limits/badge). Idempotent-guarded; review values first.

3. **Sync Stripe** (creates new products/prices, archives old, writes ids back):
   ```bash
   STRIPE_SECRET_KEY=... MASTER_DATABASE_URL=... \
     tsx scripts/pricing/sync-stripe-plans.ts            # dry run first
   STRIPE_SECRET_KEY=... MASTER_DATABASE_URL=... \
     tsx scripts/pricing/sync-stripe-plans.ts --apply    # then apply
   ```
   Review `PLAN_PRICING` and `CURRENCY` at the top of the script before `--apply`.
   Run against **test** Stripe first, verify, then live.

4. **Redeploy `apps/workers/external-api`.** The rate-limit bindings were renamed
   `RL_STARTER→RL_BUSINESS` and `RL_PROFESSIONAL→RL_SCALE` in `wrangler.toml`
   (all env blocks). Cloudflare provisions the native rate-limit namespaces from
   that config on deploy, until you redeploy, the renamed tiers won't have a
   limiter and fall back to `RL_FREE` via `getTierRateLimit`.

## Caveats / decisions still open

- **Drizzle migration tracking.** The `tenant_tier` enum-value rename is applied
  by the SQL above, not by a generated Drizzle migration (drizzle-kit does not
  emit `ALTER TYPE … RENAME VALUE` safely, it tends to drop/recreate the type).
  `packages/core/db/src/schema/master.ts` already reflects the new values. After
  applying, run `pnpm --filter @weldsuite/db db:generate:master` once and confirm
  it produces **no** destructive enum diff before committing any generated file.

- **Card-required trial, new signups only.** Done in the Rust backend (ADR
  BILL-020): a new workspace on the hosted install starts its 14-day trial by
  adding a card (a EUR 0 Mollie payment that saves a mandate), and the renewal
  job charges it when the trial ends. Existing workspaces are never asked for
  a card.

- **Currency.** `plans.currency` defaults to `EUR`, but the billing UI formats in
  `USD` and marketing shows `$`. Confirm the intended currency and set it
  consistently in the SQL row data and the Stripe sync `CURRENCY`.

- **Grandfathering.** Existing workspaces keep their current plan. The SQL updates
  the shared plan catalog rows in place, so already-subscribed workspaces move to
  the new price at their next Stripe cycle unless you branch the plan rows. If you
  need to hold existing customers at old prices, create new plan rows for
  Business/Scale instead of updating in place, and only point new signups at them.
