# WeldSuite Rust backend

WeldSuite's backend, for the hosted EU install and for self-hosted installs
(ADR API-014). It builds one binary, `weldsuite`, shipped as one container image
(linux/amd64 and arm64) and installed with the Helm chart in
`deploy/helm/weldsuite`. It was ported from Global's TypeScript workers on
Cloudflare, module by module, under a conformance suite that compared both
answers; after Global retired (ADR OPS-025), the workers and the suite were
deleted, and this is the only backend. Where the text below says what "Global"
or a TypeScript worker did, that is where the behaviour came from. The design,
the decisions and the phase plan live in the private docs repo:
`design/platform/editions-and-self-hosting.md` and
`editions-and-self-hosting-phases.md` in `weldsuite/weldsuite-documentation`.

Status (2026-10-31): **P1 (foundations), P2 (conformance suite), P3 (pilot
modules) and P4's backend (core platform) done, and P6's EU launch set
ported; P5 (infrastructure) is being proven on the EU test cluster.**
`weldsuite serve` runs the full request pipeline (session token → workspace →
tenant database → licence and read-only → feature flags → permission →
envelope) with entity events, realtime and cache behind ports;
`weldsuite consume` runs the event subscribers on NATS JetStream, and
`weldsuite migrate` and `weldsuite cron <job>` the migrations and the
scheduled jobs. It serves every module:

- **core**: everything app-api serves except `/api/partner` and
  `/public/partner-territories` (the partner
  portal) and `/api/internal` (staff); signup and provisioning on Zitadel and
  CloudNativePG (`/api/onboarding`, `workspace.provision`); buying credits
  through Mollie instead of Stripe (`POST /api/credits/checkout`, Mollie's
  webhook at `/api/webhooks/mollie`, `modules/core-platform/src/topup`); the
  workspace AI settings at `/api/ai-settings` (Rust only, mounted when the
  install has AI: `modules/core-platform/src/groups/ai_settings.rs`, see "AI");
  plan billing on Mollie (ADR BILL-014) where `BILLING_PROVIDER=mollie`:
  app-api's `/api/billing` with its shapes (`modules/core-billing`; Global's
  is Stripe, so these routes have no conformance twin and are tested against
  a recorded Mollie, `tests/billing_db.rs`), the pay links at
  `/public/billing/pay/:token`, one Mollie webhook for plans and credit
  top-ups (`bins/weldsuite/src/billing.rs`), invoices issued by WeldBooks in
  WeldSuite's own workspace, and `weldsuite cron billing-renewals`, our own
  scheduler for the mandates (see "Plan billing")
- **know**, **sign** (member side, lifecycle, `sign.finalize`, the signer
  portal's operations at `/public/sign-portal`, ADR FE-017), **pass**,
  **calendar**, **crm**, **flow**, **mail** (and its inbound path: Haraka
  as the MX, the `mail.inbound` subscriber in place of mail-inbound-worker,
  ADR MAIL-010, see "Inbound mail" below), **chat** (with its voice and
  video calls at `/api/chat-calls` on the same video provider as WeldMeet:
  join tokens from `crates/video-rooms`, the call lifecycle in
  `crates/chat-domain` (`calls`), the 25-second ring timeout as the
  `chat.call-ring-timeout` job, and the lock-screen decline at
  `/public/chat-calls/decline`), **desk** (with the
  helpdesk widget API at `/public/helpdesk-widget`, and the helpdesk
  workflow engine, `helpdesk-workflow-worker`, in process: its
  `ConversationWorkflow` is the `desk.conversation-workflow` job and its
  `AssignmentRouter` keeps each workspace's round robin on Valkey;
  `crates/desk-domain/src/workflow`; the SLA engine, `crates/desk-domain/src/sla.rs`,
  re-derives a conversation's clocks on every write and `weldsuite cron
  desk-sla-sweep` announces warnings and breaches; the reports' CSV exports,
  the wallboard and the phone report, and the scheduled report emails, which
  `weldsuite cron desk-report-sweep` sends on the customer mail relay behind
  the outbound guard; problem management, `/api/desk/problems` and a
  conversation's problem link, `crates/desk-domain/src/problems.rs`; and the
  service catalogue, `/api/desk/catalog` with requests, approval steps and
  the WeldFlow tasks of an approved request through `flow-domain`,
  `catalog.rs` and `fulfilment.rs`; the help center's catalogue pages are
  part of `/api/portal`, which is not served here) and **stash** (the WMS; the
  pick-list ship action records the shipment and calls no carrier)
- **commerce** (WeldCommerce, rebuilt in Rust only, ADR COM-009: no
  TypeScript worker and no conformance suite, its own tests in
  `modules/commerce/tests`): the overview, and the catalogue. `/api/products`
  moved here from the stash crate with stash-api's behaviour, so the
  "stash: products" suite still runs against it (the prefix stays stash's in
  `@weldsuite/api-modules` while Global's stash-api serves it); its variants
  (`/api/products/:id/variants`, SKUs and barcodes unique among live products
  and variants) and `/api/categories` (the tree, manual members, automated
  members evaluated on read) are Rust only
- **ads** (WeldAds: ad platform connections, listed and disconnected, their
  ad accounts and the campaigns on them, created and edited in WeldSuite)
- **social** (WeldSocial: accounts, posts, campaigns, media, approvals, team,
  settings and analytics; `weldsuite cron social-publish` sends the posts a
  member released to Facebook, Instagram and LinkedIn, where our app at the
  network is set up)
- **data** (WeldData: the Lemlist lead database search with its cache,
  lists and saved leads, converting leads into CRM people and companies and
  onto CRM lists, enrichment columns and cells, the enrich field definitions
  and enrichment views; a column run is the `data.welddata-enrich` job,
  the `WELDDATA_ENRICH` Workflow: Findymail for emails through
  the outbound HTTP port, the company's own website for phone numbers, read
  on public addresses only, and the AI action stubbed as on Global)
- **hr** (WeldHR: the employee directory, departments, client assignments,
  on- and offboarding, shifts, attendance, leave, open shifts and shift
  requests, work locations, expense declarations, sick reports,
  announcements, coaching, evaluations, KPIs and milestones, My HR, and
  payroll: employers, schedules, employee
  pay, runs, payslip PDFs, SEPA and NACHA files, the loonaangifte, US forms,
  corrections, annual statements and the WeldBooks journal; the Dutch and US
  engines are `crates/payroll-domain`, checked against vectors the
  TypeScript engines write, `pnpm rust:payroll-fixtures`)
- **call** (WeldCall, telephony on Telnyx: calls and their prepaid minutes,
  call intelligence (phone numbers, the WebRTC token, statistics, call
  transcriptions), the WeldDesk phone channel's voice agents (Telnyx AI
  assistants) and inbound routes (an AI agent, a forward, the team's agents
  rung in their browsers on a softphone credential each, with the waiting
  queue, voicemail and a keypad menu: `desk_phone_inbound`, `_queue`,
  `_ring`, `_legs` and `_softphone` in `modules/call/src`, as the worker's
  services are split; the queue's events go out on the realtime port and
  who is online is read from live presence), number porting with its documents in the
  `STORAGE` bucket, telephony (searching and syncing the account's numbers,
  addresses, ordering requirements, the price list), and the Telnyx webhook
  at `/public/webhooks/telnyx`, its Ed25519 signatures checked as on Global:
  porting events, inbound calls routed by the dialled number into a WeldDesk
  phone conversation, call events, the live AI transcript, and the voice
  agent's `lookup_crm` tool. Telnyx is called through the outbound HTTP port.
  Buying a number and submitting a port are Stripe checkouts through Global's
  billing-worker: they answer as when billing-worker cannot be reached, and
  billing-worker's fulfilment callback (`/api/internal/telephony`) as without
  Stripe. An inbound call marks the desk SLA due, as the worker does. A
  customer's own phone system (`/api/desk/phone/sip-trunks`: a Telnyx IP or
  credential connection per trunk, its numbers ordinary numbers, a call to
  one let in only on its trunk's connection; `sip_trunks`, `sip_trunk_routes`,
  `sip_trunk_inbound`, `telnyx_connections`; the optional
  `TELNYX_OUTBOUND_VOICE_PROFILE_ID` and `TELNYX_SIP_HOST`). Live call
  translation needs `@weldsuite/ai`: its routes answer 503 `ai_unavailable`
  and the `call.transcription` webhook is ignored, under the `desk-ai`
  feature the platform already hides)
- **host** (WeldHost: domains, their dashboard, search and availability
  through Realtime Register's ADAC checker (its REST check on OTE), priced
  from the master `domain_pricing`, the registrar toggles, sync, auth codes,
  registration polling and incoming transfers on Realtime Register (and the
  legacy Cloudflare Registrar for its rows), external domains and their
  ownership check over DNS over HTTPS, DNS zones and records on Hetzner's
  Cloud DNS (behind the `DnsHost` port),
  email forwards and Realtime Register's process webhook at
  `/public/webhooks/realtime-register`; the WeldReach guards read the tenant's
  `reach_domains`. Buying and renewing a domain is a Mollie charge through
  plan billing (ADR HOST-009), renewed by `weldsuite cron domain-auto-renew`;
  staff set the TLD prices on the admin console's Domain Pricing page, which
  imports Realtime Register's price list through `/internal/host`. Not
  ported: the test environment's DNS sandbox (a D1 emulator of Cloudflare's
  API))
- **meet** (WeldMeet: meetings, invitations with their calendar file,
  instant meetings, live sessions with join, leave, end and the waiting
  room, host controls, the in-meeting chat, CRM transcripts, the wallet gate
  for meeting AI, and the video provider behind `crates/video-rooms`:
  RealtimeKit or LiveKit, which
  `VIDEO_PROVIDER`/`LIVEKIT_URL` select. RealtimeKit's signed webhooks are
  served as on Global; LiveKit's (`/api/webhooks/livekit`, Rust only) track
  presence and the end of a room, with no recorder or AI events. Both end
  WeldChat calls whose room emptied and mark who left them, and "one live
  call at a time" spans meetings and WeldChat calls both ways. The
  `MEETING_AI` Workflow ("transcribe afterwards" over the stored MP3 in
  frame-aligned chunks, and the summary of a transcript, each charged per
  meeting minute) is the `meet.meeting-ai` job on `crates/ai` (Voxtral, and
  the summarize task's model) when an AI provider is configured. Recordings
  are read from the private files bucket, at
  `workspaces/<workspace>/meeting-recordings/<session>/<file>` (a session
  names them `<workspace>/<session>/<file>`). Not served: the recording-copy
  and backfill Workflows (the routes answer as the worker without the binding
  does), and nothing records a live meeting yet; see `meet-transcription` and
  `meet-recordings` below)
- **reach** (WeldReach, cold-email outreach: access, settings, the
  connected domains and mailboxes (a workspace connects
  a mailbox it already has with its SMTP and IMAP login; both are checked
  before anything is stored, encrypted with the keyring), prospects and their imports,
  lists, campaigns, suppressions, the overview, the reply inbox with answers
  sent from the customer's own mailbox over SMTP (lettre), and the CRM
  hand-off, all behind the `weldreach` app-access gate; the shared logic is `crates/reach-domain`.
  The inbox subscription is Global's billing-worker (Stripe); here a
  connected mailbox costs nothing extra:
  `GET /billing` is `null` and `POST /billing/setup` answers 409
  `BILLING_OFF` (the platform leaves out the payment step). The send engine
  runs as `weldsuite cron reach-send-sweep` and the `reach-send`
  subscriber of `weldsuite consume` (NATS stream `REACH_SEND`; without
  NATS the cron sends itself), with the hourly `reach-warmup-sweep`. Replies, auto-replies and bounces
  are read from the connected mailboxes over IMAP every five minutes
  (`reach-reply-sweep`), without marking anything as read and keeping only
  mail that belongs to a campaign; mail forwarded to a reply address comes
  in through Haraka: see "Inbound mail" below. The AI label of a reply is
  not available (no AI port, as for mail AI): a reply that answers a
  campaign is labelled `unclassified`, as reach-api does without a model,
  and a person labels it. The warmup network (`reach-warmup-worker`,
  `modules/reach/src/warmup_network`): the pool's mailboxes write to each
  other over their own SMTP logins (lettre) and the recipient engages each
  mail over IMAP (`async-imap` over rustls, the `ImapConnector` port:
  found, rescued from Junk, opened, flagged, sometimes answered), as
  `weldsuite cron reach-warmup-dispatch` (every minute),
  `reach-warmup-plan` (every 30 minutes, with the login recheck) and
  `reach-warmup-daily` (02:30 UTC: ramp, stats, auto-pause and resume,
  cleanup of old warmup mail), and the `reach-warmup-send` and
  `reach-warmup-engage` subscribers of `weldsuite consume` (NATS stream
  `REACH_WARMUP`; without NATS the dispatch sends and engages itself); kill
  switch `weldreach-warmup`. The corpus is the built-in one: Global
  refreshes it monthly with AI, which these editions do not have. Parity:
  `tests/warmup_parity.rs` and `tests/warmup_planner_parity.rs` against
  fixtures the worker wrote (`pnpm rust:reach-warmup-fixtures`))
- **books** (WeldBooks, one crate per area on `crates/books-domain`, plan
  and status in `modules/books/PORTING.md`: the ledger (entities, settings,
  GL accounts, journal entries, fiscal periods, tax rates, FX rates on the
  ECB feed, dimensions); sales (invoices with their designed templates and
  the printed invoice, Brazil's Pix BR Code included, payments, recurring
  invoices); purchases (bills, accounting contacts, documents, W-9 requests
  and `/public/w9`, payment runs with NACHA, checks and Positive Pay);
  banking (accounts, transactions, deposits, reconciliation and its rules,
  bank feeds on Ponto over mTLS and Enable Banking); US sales tax (settings, agencies, jurisdictions, rules,
  zones, exemption certificates, reports, nexus, returns and the tax
  calendar, on the manual engine and Avalara); reports and US
  compliance (financial reports, dashboard, XAF export, payroll imports and
  Gusto, fixed assets and depreciation, Form 1099 and its filings); VAT, GST
  and Brazil (VAT returns, ICP declarations, the GST worksheet, br-tax, NF-e
  and NFS-e on Focus NFe, received fiscal documents and the Focus webhook at
  `/public/fiscal-webhooks`). Every third-party API goes through the
  outbound HTTP port. `weldsuite cron books-sweep` runs the daily sweep:
  overdue invoices, due recurring invoices, the ECB rates, the US tax
  reminders (in-app notifications to owners and admins, sent once: the
  markers live in the cache with their TTL) and the depreciation due. hr's
  pay run journal posts in process (`books_domain::payroll`); the
  integration workers' bank feed endpoints are `books_domain::bank_feeds`,
  for when those workers are ported. Document OCR reads the file through
  `crates/ai` (Mistral OCR with a document annotation; `books-ocr` is listed
  unavailable only without an AI provider). Not ported: filing through
  Digipoort, in `unavailableFeatures`)
- **docs** (WeldDocs: documents as WeldDrive files, room sessions, the live
  snapshot, version history with restore). Live editing runs in the
  collab-rooms service, the same `DocRoom` the worker runs, on Node beside this
  server (`rust/docs/collab-rooms.md`, the chart's `collabRooms`): the
  server calls each room over HTTP on the pod that holds it and proxies the
  room sockets (`/api/docs/connect`); the engine stays TypeScript
- **sheets** (WeldSheets: spreadsheets as WeldDrive files and WeldFlow
  project sheets, room sessions, .xlsx/.csv/.tsv imports and exports, the
  in-place conversion of old project sheets, version history with restore,
  connected tables). Its rooms are the same `SheetRoom` the worker runs, in the same
  collab-rooms service, and the work its routes do without a room (a new
  workbook, reading an import, a version's .xlsx, a connected table's
  listing with the workspace's database) is the sheets engine there
  (`SHEET_ENGINE`, `packages/domains/sheets/src/engine-ops.ts`); scheduled
  refreshes run on the rooms' alarms. Not ported: `/internal/agent/*` (the
  `SheetsInternal` entrypoint the WeldAgent tools call from agent-api,
  chat-api and app-api), which waits for those workers' ports
- **board** (WeldBoard: boards as WeldDrive files and WeldFlow project
  whiteboards, the old `project_whiteboards` listed beside a project's boards
  and converted in place on first open, templates, imports, room sessions,
  the live snapshot, the SVG render and thumbnail, version history with
  restore, record cards, stickies made WeldFlow tasks, and link previews
  fetched through `PublicLinks`: public addresses only, each redirect
  checked). Its rooms are the same `BoardRoom` the worker runs, in the collab-rooms
  service, and the work its routes do without a room is the board engine there
  (`BOARD_ENGINE`, `packages/domains/board/src/engine-ops.ts`). The AI
  actions answer 503 (`agent-ai` is unavailable and the editor hides them).
  Not ported: `/internal/boards/*` (the `BoardsInternal` entrypoint the
  WeldAgent tools and mcp-server call). `/v1/whiteboards` still serves
  `project_whiteboards`; it is to move onto boards where WeldBoard is offered,
  as on Global, since a whiteboard someone opens is converted and leaves that
  table
- **panel** (WeldPanel, product analytics, phase 1: projects with their
  token, settings, pausing, rotation and the install check at
  `/api/panel/projects`, kept in step with the master
  `panel_project_registry` row and the cache record the collector reads;
  and the public collector panel-ingest is on Global, served at
  `/public/panel` and, so a snippet's script origin is a collector, at the
  root of every host: the SDK and its recording and web vitals plugins
  (`/s.js`, `/rec.js`, `/v.js`), `/c/{token}`, `POST /e`, recording chunks
  (`POST /r`), heatmap snapshots (`POST /snap`) and the server API with
  secret keys (`POST /v1/track`, `/v1/import`). What Cloudflare gives the
  collector is, here: the events stream (Pipelines into the Basin table
  `panel.events_v1`) is a NATS JetStream stream, one message per row on
  `panel.events.v1.<workspace>`, deduplicated on the event id; the replays
  bucket is the panel bucket (`S3_BUCKET_PANEL`): recording chunks under
  `replays/` with Global's keys (`<tier>/<workspace>/…`, what `r2_key`
  holds), heatmap snapshots under `snapshots/`, and the chunk index rows go
  to `PANEL_STATE` on `panel.replays.v1.<workspace>` for `panel-writer`;
  the daily salt of the cookieless visitor hash (the
  `PanelSalt` Durable Object), the per-workspace daily event and recording
  counts (`PanelUsage`) and the per-address rate limits (panel-ingest's
  Workers rate limiting, the same limits per minute) live in Valkey, the
  salt claimed by the first pod and expiring as the object's alarm deletes
  it; the client address is the first `X-Forwarded-For` hop, as
  panel-ingest reads it (a site's first-party proxy passes the visitor's
  there), the connecting address the hop `TRUSTED_PROXIES` from the right,
  and the geo comes from a proxy's `X-WeldPanel-Country`/`-Region`/`-City`
  or Vercel's `x-vercel-ip-*` headers, else, where panel-ingest read
  Cloudflare's `request.cf`, from the client address looked up in the geo
  database (`PANEL_GEOIP_FILE`: DB-IP's IP to City Lite in the image, with
  English region and city names as `request.cf` gave them; the address is
  looked up, never stored), else `country`, `region` and `city` stay null. Mobile
  batches (`lib: "mobile"`) take their place and device columns from their
  `$` properties. People and group operations (`$identify` links, profile
  and group profile operations, the group-type slots that decide which
  `$group_<type>` properties an event keeps) and the live view's touches go
  where panel-ingest calls its `PanelProject` object, to the collector's
  side of the project state: the operations on NATS (`panel.ops.v1.<ws>`,
  applied by `weldsuite consume`'s `panel-state`), the group types, erased
  ids and live view in Valkey, never a tenant database; without Valkey or
  NATS they are checked and accepted, and events keep their properties as
  sent, as panel-ingest without the binding. A project or secret key record
  missing from the cache is read from the master registry (with the replay
  tier of the workspace's plan); the quota state is read from the cache,
  where the usage settlement writes it)
- **connect** (WeldConnect: workflows, their engine as the
  `connect.execute-workflow` job and the scheduled runs, workflow webhooks
  and WeldFlow's GitHub links in `modules/connect`; connect-api's
  integration routes are core functionality in `modules/core-integrations`:
  workflow integrations, outbound webhooks, the GitHub connection, the CRM
  and ad integrations, and the store and accounting connectors (WooCommerce,
  Shopify, Picqer, Moneybird, Odoo, bol): connecting (API keys, WooCommerce's
  app authorisation with its public callback
  `POST /webhooks/woocommerce/auth`, the Moneybird OAuth flow),
  the sync engine with its mappers and ingest (`crates/connect-domain`),
  provider webhook registration and ingest, and the WeldBooks to Moneybird
  push. Not ported: AI workflow generation and AI steps (`weldconnect-ai`)
- **forms** (WeldForms, built in both backends from the first route, ADR
  FORMS-001: the forms engine `@weldsuite/forms-engine` held equal by its
  fixtures; forms with their revisions (409 `REVISION_CONFLICT`), templates
  (`catalogs/forms-templates.json`, `pnpm rust:catalogs`), publishing with
  versions, the public link in the master `form_link_registry` and the
  content screen, restricted forms, folders, themes, workspace settings, the
  monthly response quota (`crates/core-domain` plan limits), media, the
  members-only fill page, and the respondent side at `/public/forms` behind
  `FORMS_PORTAL_SECRET` (ADR FORMS-002): the public cache, views, sessions
  (HMAC tokens byte for byte the worker's), codes through the outbound guard,
  ALTCHA or Turnstile (ADR FORMS-005), progress, uploads and submit. What
  Global keeps in KV and the `FormCounters` Durable Object lives on the cache
  port (Valkey: atomic counters for views, rate limits and wrong codes);
  responses with answer filters in SQL, the summary and insights, CSV and
  XLSX exports, the GDPR erase and a person's responses across forms;
  invitations (personal links in the master `form_invitation_registry`,
  through the outbound guard, source `forms`) with reminders by hand and on
  the `forms_reminders` due index, and the daily digest on `forms_digest`
  (`weldsuite cron forms-reminders`, `forms-digest`); integrations with
  their dry run; `ProcessResponseWorkflow` is the `forms.process-response`
  job with its steps: CRM, Desk and Flow (as the member who set the
  integration up, through `crates/crm-domain`, `desk-domain`,
  `flow-domain`), the notifications, the receipt and the quota notices. The
  AI routes answer 503 `ai_unavailable` (ADR AI-011). The engine is `crates/forms-engine`, which WeldSheets' rules
  for the `form_responses` connected table read too)

The integration workers (`integration-webhook-worker`, `integration-sync-worker`)
have no module id; `modules/integrations` serves their parts that are ported at the
workers' own paths beside `/api` (point a provider, or an `integration-webhooks.<domain>`
ingress host, at the server), with conformance suites named `integrations: …`:

- **bank feeds**: `POST /webhooks/bank-feeds/:provider` (Ponto's RS512 token with `PONTO_APPLICATION_ID`, its key fetched from
  Ibanity's webhooks API over the Ponto mTLS certificate and cached, the events keyed by
  the Ponto organization a link indexes; Enable Banking, and Ponto without the id, are
  polled, so refused), forwarding to
  WeldBooks' internal bank-connection routes in process (`books.rs`, once books is in
  `RUST_PORTED_MODULES`; until then the forward fails as without `BOOKS_INTERNAL` and
  the delivery is still acknowledged), and `weldsuite cron bank-feed-due` (the master
  `bank_feed_connection_index`)
- **GitHub**: the App's `POST /webhooks/github` (the installation's workspace from the
  cache, else the master `merge_provider_index`, else a scan of the tenants that writes the
  index row; the installation's status on its WeldMerge connection, `merge_connections`,
  which also leaves the index when it is uninstalled; one inbound sync per link per minute;
  pull requests, reviews, checks, issues, issue comments and the installation lifecycle
  forwarded to WeldMerge in process) and the Workflows as jobs, `integrations.github-project-sync`
  (`GITHUB_PROJECT_SYNC`, which WeldConnect's "Sync now" now starts on Kubernetes) and
  `integrations.github-project-outbound` (`GITHUB_PROJECT_OUTBOUND`, which WeldFlow's task
  routes start for a task created, edited, moved or deleted on a linked project)
- **WeldMerge's provider webhooks**: `POST /webhooks/merge/:provider/:key` (GitLab,
  Bitbucket Cloud, Azure DevOps): the repository's webhook key resolved to its workspace
  through the master `merge_provider_index` (cached), and the raw delivery with its
  allow-listed headers handed to WeldMerge's provider-event intake in process, which checks
  the signature with the repository's own secret (401 refused, 404 unknown, 413 over a
  megabyte, 502 when the intake fails, 503 when the lookup fails or merge is not served)
- **CRM sync**: the `CRM_SYNC` Workflow as the `integrations.crm-sync` job (Attio,
  HubSpot and Google Calendar into companies, people, opportunities and calendar
  events, through the field mappings; WeldConnect's CRM routes and its internal sync
  route start it), the providers' webhooks (`POST /webhook/:connectionId`, Attio's
  HMAC; `POST /webhook/hubspot`, the portal found by KV or a scan of the workspaces;
  `POST /webhook/gcal/:connectionId`, which starts an incremental sync through
  WeldConnect's internal route, `CONNECT_INTERNAL` answered in process with
  `INTERNAL_API_SECRET`), and `weldsuite cron crm-due`: where Global keeps one D1
  `crm_sync_index` row per connection, the master `workspace_due_index` (kind
  `crm_sync`, marked when a CRM connection is made) says which workspaces to open
  and the tenant's connections say what is due (last sync plus the interval; a Google
  watch renews a day before it expires). Parity of the job with the Workflow:
  `tests/crm_jobs_parity.rs` against `tests/fixtures/crm_jobs.json`. The CRM providers
  deliver to `APP_API_PUBLIC_URL` (this server) when it is set: WeldConnect registers
  Attio's webhook and Google's watch channels there instead of Global's
  integration-webhook hosts
- **WeldConnect's integration triggers**: `POST /integration-webhook/slack` (Slack's app
  URL, `SLACK_SIGNING_SECRET`, the team's `slack_team:` KV entry),
  `/integration-webhook/twilio/:id` and `/github/:id` (the connection's own secret), each
  matching active workflow's trigger dispatched to `EXECUTE_WORKFLOW` (WeldConnect's
  `connect.execute-workflow` job); and `weldsuite cron workflow-polls`, the Google Sheets,
  Gmail, Google Calendar and Airtable poll triggers and the RSS and Atom feed triggers
  (`workflow_feeds`, what each feed's last check saw), where Global keeps the D1
  `tenant_work_index` (kind `workflow_poll`) and these editions the master
  `workspace_due_index` of the same kind, marked when a workflow with a poll trigger is
  saved active (Global's one-time seed of every workspace has no equivalent). Parity of the
  polls with the worker's cron: `tests/poll_parity.rs` against
  `tests/fixtures/poll_jobs.json`
- **WeldConnect's connectors**: `POST /webhooks/connectors/:connectionId` (a store's or
  Moneybird's webhook, handed with its signature headers to WeldConnect's internal
  `connector-event` route for the workspace of the `connconn:` KV entry);
  `weldsuite cron connector-catchup`, where Global keeps
  one D1 `connector_sync_index` row per connection with a copy of its credentials: the
  master `workspace_due_index` (kind `connector_catchup`, marked by every sync a person or
  a connect flow starts) says which workspaces to open, the tenant's connections say what
  is due (six hours after the last sync, a back-off after a failed one), each due
  connection is probed for changes and caught up through WeldConnect's internal
  `catch-up` route on a hit (Global's daily count reconcile is not ported); and
  `weldsuite cron moneybird-push`, another push pass for the workspaces whose last one
  left work (kind `moneybird_push`, Global's `tenant_work_index`). The worker's
  `POST /webhooks/woocommerce/auth` forward needs no port: connect answers that path
- the entity-webhooks queue consumer and the outgoing-webhook retry sweep are the hub's
  `webhooks` subscriber (`crates/subscribers`), already


personal-api (consumer WeldMail and WeldCalendar on a person's own account,
outside any workspace: ADR MAIL-008, DATA-011) is not served: it went with
the consumer product (ADR OPS-025), first the worker and then its Rust port
(`modules/personal`), with the shared personal database's migrations and
`weldsuite migrate --personal`, which is still accepted and does nothing.
The master tables that name a personal account (the outbound ledgers, the
mail account registry) stay, and the inbound path (`crates/mail-inbound`)
still skips personal addresses.

The public API (external-api, `api.weldsuite.eu` on the hosted install) is served at
`/v1` on the same host as `/api` (`modules/external-api`, in progress): its own
authentication instead of the session pipeline (`wsk_` keys through the master
`api_key_registry` and the live key row, `wsat_` app tokens, both cached on
the cache port), the licence and read-only gate, the per-workspace rate limit
on the cache's counters (Valkey, exact across pods), `GET /v1`,
`/v1/health/db`, `/v1/settings`, and WeldApps' surface: `POST /v1/oauth/token`,
`/v1/app-storage` and `/v1/user-apps` (the `weld` CLI). It is not an
`api-modules` module, so it is not in `RUST_PORTED_MODULES`: each `/v1`
object group is mounted where its module is. The WeldApps gateway reaches it
over HTTP through the release's own Service (the chart sets `EXTERNAL_API_URL`).
The `/v1/<object>` groups served so far: CRM (people, companies, leads,
opportunities, pipelines, pipeline-stages, activities, quotes), Flow
(projects, tasks, time-entries, milestones, goals, sprints, task-comments,
task-tags, project-documents/files/labels/members/messages, whiteboards),
desk's articles, tickets and conversations (on `desk-domain`'s inbox),
chat (channels, channel-members,
chat-messages/bookmarks/drafts/sections), calendar (calendars,
calendar-events), social (accounts, campaigns, analytics, media, and posts
with publishing through `social-domain`), WeldBooks
(the read-only ledger, accounting-settings, accounting-contacts), WeldHost
(domains with their DNS zones and records, kept local as on Global), WeldKnow
(knowledge-spaces and -pages, on `know-domain`'s access rules), the
drive (files with their content, folders, drive aggregates), WeldConnect
(webhooks with the event catalog in its declared order, workflows with
schedules and executions),
WeldFlow's project-sheets list (with `sheets`), and WeldMail
(`modules/external-api/src/mail`: mail-accounts, -messages, -threads,
-labels, -folders, -drafts and -attachments, and sending: uploads,
compose, reply, forward and draft-send, under the API's policies of a
verified sender domain and the account's daily limit). A workspace key or
an app token acts as the workspace there and opens shared mailboxes only;
a personal key opens what WeldMail opens for its member. The shared mail
logic (the principal's access, the public account shape, folders, drafts,
uploads, forward) is `weldsuite-mail-domain`, which WeldMail's own routes
send through too; an attachment the virus scan locked downloads as 403 or
409, as in WeldMail.
WeldDesk's BI connector, the read-only OData 4.0 feed at `/v1/odata`
(`modules/external-api/src/odata`), is mounted with desk's groups: its
tables come from `catalogs/odata.json`, which `pnpm rust:catalogs` exports
from the worker's catalog, the API key is also accepted as the Basic
password on that path, and request values reach SQL only as bound
parameters.
Their bodies are validated with the client packages'
Zod schemas, generated as data from the deleted worker (`schemas_gen.rs`,
read by `zod.rs`), with the tables' insert and patch statements
(`tables_gen.rs`); both are edited by hand now. Not
yet: custom-objects and reach.
WeldPanel's read API, `/v1/panel` (`modules/external-api/src/panel.rs`, scope
`panel:read`, ADR PANEL-013), is mounted with panel's routes: projects, the
typed query (a spec, never SQL), reports and their results, dashboards,
cohorts, event names, people and groups. Each call goes, in process, to
WeldPanel's allow-listed read handlers (`weldsuite_panel::internal_v1_router`,
which the binary hands to external-api, since module crates don't depend on
each other): a personal key acts as its owner, with their WeldPanel
permissions and private reports; a workspace key or an app token sees shared
reports and dashboards only. The MCP server's `weldpanel_*` tools call it.

The MCP server (`mcp-server`, `modules/mcp`, design in `docs/mcp-server.md`)
is served at `/mcp` (with the EU values on a host of its own, `mcp.<domain>`,
set by `config.mcp.serverUrl`), with its OAuth discovery documents at
`/.well-known/oauth-protected-resource` and
`/.well-known/oauth-authorization-server` (the issuer's metadata passed
through: the OIDC provider's OpenID configuration, with the scopes its
tokens need advertised). The bearer token
is an access token the server's own session
verifier accepts (the issuer's, the organization from
`OIDC_ORG_CLAIM`; Zitadel registers no client by itself, so each MCP client
is an app registered there first, and an account in several workspaces
can't sign in yet); the member's effective permissions in that workspace are
the authority, and each workspace has a per-minute limit by plan on the
cache's counters. Its tools are the TypeScript server's catalog, generated
from the deleted worker (`catalog/tools.json` and `src/args_gen.rs`:
`tools/list`'s definitions, each tool's route into `/v1`, its Zod shape as
data), edited by hand now; a call
runs the public API's `/v1` router in process with the member as the caller
(method-aware permissions in place of key scopes), so a tool is offered once
its `/v1` group is served. Not yet offered: the tools of the `/v1` groups
above that are not ported yet, the routes whose MCP copy differs from
external-api's (creating a project or a product, tickets and conversations,
social media) and the MCP-only social approvals and media upload, the
WeldObjects tools (`/v1/custom-objects`), and `submit_feedback`.

Features this backend lacks inside the modules it serves are listed in
`/config.json` as `unavailableFeatures` (`bins/weldsuite/src/edition.rs`), so
the platform hides them: SSO connections, billing (without
`BILLING_PROVIDER=mollie`), WeldReach inbox billing (always), credit
top-up (without Mollie), paid apps,
desktop sign-in, analytics, search reindex, company logos, mail domains, free
`weldmail.com` addresses, mail AI, help center custom domains,
sending the loonaangifte over Digipoort, WeldBooks document OCR, filing VAT
returns through Digipoort, buying or porting phone numbers, buying or
renewing domains, WeldMeet transcripts and summaries and recordings,
WeldConnect's AI (`weldconnect-ai`: the editor's Generate with AI, AI steps), and
WeldAgent's AI (`agent-ai`: the assistant chat, agent runs, routine tests
and teach mode, on Claude Managed Agents and `@weldsuite/ai` on Global).
Others follow the deployment rather than the code, among them `collab-rooms` (WeldDocs,
WeldSheets and WeldBoard, hidden altogether) when no collab-rooms service is configured
(`COLLAB_ROOMS_URLS`, the chart's `collabRooms.enabled: false`),
`chat-calls` (WeldChat's call buttons) when no video provider is
(`LIVEKIT_URL` with `LIVEKIT_API_KEY`/`LIVEKIT_API_SECRET`, the chart's
`config.video`), and `panel-analytics` (WeldPanel's reports, users,
recordings and the rest beyond projects and the install instructions) when
WeldPanel has no store (`S3_BUCKET_PANEL`, the chart's `config.panel.bucket`).
Routes left out on purpose are in their suite's `excludedRoutes`, with the
reason. Not ported yet (P8):
agent, and the rest of the edge workers (the rest of `external-api` and
of `mcp-server`'s tools, above; the integration workers are ported).
WeldAgent stays
off on Kubernetes while there is no AI provider: an agent that cannot chat
or run does nothing for a user, so its data routes are not ported either
and wait for an EU AI provider. Its event subscriber (`weldagent`) and the
hourly routine sweep run agents and stay off with it.

## Layout

```
rust/
  Cargo.toml            workspace: shared package metadata, lints, dependency versions
  rust-toolchain.toml   pinned compiler (CI and local builds use the same one)
  deny.toml             cargo-deny: allowed licences, advisories, sources
  clippy.toml           clippy settings (product names allowed in docs)
  .cargo/config.toml    build settings (prebuilt NASM for aws-lc on Windows)
  catalogs/*.json       shared catalogs: the TypeScript-owned ones regenerated by `pnpm rust:catalogs`
                        (entity events, permissions, flags, AI, forms, sheet data, WeldConnect templates);
                        the backend-only ones (api-modules, record-chat, core-platform-prefixes,
                        first-party-origins, connectors, odata, WeldConnect's pickers) edited by hand
  catalogs/emails/      generated by `pnpm rust:emails`: the system email templates as minijinja; don't edit
  docs/spikes.md        the answers to spikes S3 (PgBouncer) and S4 (thousands of tenants)
  Dockerfile            the image (distroless, nonroot, cross-compiled for arm64) with the platform SPA; context is the repo root
  bins/weldsuite/       the one binary: `serve` (routes/, infra.rs), `consume` (consume/), `cron <job>` (cron.rs), `migrate` (migrate.rs)
  bins/weldsuite-licensor/ issues and inspects licences (ADR OPS-028), signing on a PKCS #11 hardware token; not in the image
  crates/kit/           envelope, errors, ids, CORS, request id, pagination, cursors, zod-shaped validation;
                        for tests (feature `openapi-contract`), the native apps' OpenAPI files checked
                        against the routes (apps/mobile-shared/README.md)
  crates/catalogs/      entity events, permission keys, flags, API modules (+ Rust flag), origins
  crates/codemode/      the MCP server's run_code sandbox: Boa built for wasm32-wasip1 (guest/, its own
                        workspace, built by build.rs) run under wasmtime (ADR API-020)
  crates/auth/          session tokens: an OIDC provider's (WeldID, Zitadel; discovery, fetched JWKS), step-up second factor
  crates/permissions/   @weldsuite/permissions: matching, per-app checks, grants, resolution, route layer
  crates/db/            master DB, workspace → tenant pool, database_url sealing and opening, Postgres errors,
                        atomically, Drizzle-shaped rows, permission lookups, SeaORM on the pools (orm.rs:
                        `orm(&pool)`, and `OrmConn` for ORM statements inside `atomically_with`)
  crates/migrations/    the journaled migrations (../migrations), embedded
                        at build time, and the runner behind `weldsuite migrate` (see "Migrations" below)
  crates/schema/        the schema: the master and tenant tables as SeaORM entities, each serializing to
                        the row Drizzle returned, with what the entity can't say (defaults, indexes,
                        constraints) as DDL data; `<kind>::schema()` builds drizzle-kit's snapshot from
                        them, which must equal the newest migration's (tests/snapshot.rs); the differ
                        (diff.rs, drizzle-kit's SQL for every migration in history, tests/differ.rs)
                        and the generator behind `pnpm db:generate` (generate.rs, `weldsuite-schema`)
                        (ADR DATA-019)
  migrations/           the master and tenant migrations, generated from crates/schema in drizzle-kit's
                        layout: NNNN_<name>.sql, meta/_journal.json, the newest five snapshots
  crates/pipeline/      the gates after auth: licence, read-only, app access, feature flags
  crates/ports/         ports (cache, event bus, realtime, flags, files, jobs, system mail, identity, database provisioning, IMAP),
                        their test doubles, in-process jobs
  crates/events/        @weldsuite/entity-events: the hub message and the fire-and-forget publisher
  crates/subscribers/   the hub subscribers `consume` runs: audit log, search index, outgoing webhooks, realtime;
                        audit log streams (audit_streams.rs: the SIEM push the audit subscriber makes a few
                        seconds after each batch, once its rows have settled, Splunk HEC or an HTTPS collector;
                        safe_url.rs: the URL rules of a stream);
                        tests/fixtures: what the TypeScript consumers did, recorded before they were deleted
  crates/testkit/       what module integration tests share: a caller with chosen permissions, the
                        events a call publishes, a test company (dev-dependency only)
  crates/mail-inbound/  mail-inbound-worker's port (MAIL-010): postal-mime's parser, the Authentication-Results read,
                        spam and promotion scoring, thread matching, the registry lookup, the Postgres mailbox store's
                        ingest, mail rules, notifications, the WeldDesk and WeldBooks inboxes; the `RCPT TO` check
                        `serve` answers and the `mail.inbound` subscriber `consume` runs; tests/fixtures: what
                        mail-inbound-worker did, recorded before it was deleted
  crates/mta/           WeldSuite's own MTA (MAIL-011, `weldsuite mta`): submission, the queue in its own database,
                        direct delivery with DKIM, shaping, the bounce MX, MTA-STS and TLS-RPT; the per-IP warm-up
                        (warmup.rs: a daily cap that rises one step only after a UTC day that sent half of it,
                        `MTA_WARMUP_*`; `weldsuite mta warmup` shows each IP's step). Running it:
                        deploy/hetzner/README.md, "Mail"
  crates/sandbox/       WeldAgent's sandbox on Kubernetes: gVisor pods through the Kubernetes API, the client of the agent
                        in them, SearXNG search, the sandbox and web tools, the isolation check (see "AI")
  crates/adapters-oss/  open-source adapters: Valkey cache + pub/sub, NATS JetStream, Restate jobs, flags in the master DB,
                        files over the S3 API, system mail over SMTP, IMAP (async-imap), identity on Zitadel or WeldID, workspace databases on
                        CloudNativePG shards; `realtime.rs` is the realtime backplane's wire format on Valkey (stamped
                        events, replay log, presence)
  crates/realtime/      the realtime WebSocket gateway in `serve` (the realtime-worker's hubs and rooms, every pod,
                        Valkey between them); mounted by bins/weldsuite/src/realtime.rs
  crates/lakehouse/     WeldPanel's store (EVT-019): the five `panel.*_v1` Iceberg tables, our own Iceberg catalog on
                        the master database (`pg_catalog.rs`, tables from master migration 0072), appends fenced on the
                        NATS sequence, the replace-files commit (compaction, erasure, retention), expiry, the orphan
                        sweep, and DataFusion over them (`in_subquery.rs`: the cohort filters DataFusion 54 can't plan
                        alone); its tests need `WELDSUITE_TEST_DATABASE_URL` and run the whole SQL corpus
  crates/panel-domain/  @weldsuite/panel-domain/query: WeldPanel's report compiler (spec → SQL, byte for byte the
                        TypeScript's), the runner behind an executor trait, the result shapes and the cache key;
                        tests/corpus.rs compiles every `compiler` entry of the SQL corpus and compares
  crates/zod/           Zod 3 schemas as data and the parser zValidator is: Zod's issues, codes, paths, messages and
                        async order (external-api's and panel's schemas as data, generated from their deleted workers)
  crates/emails/        @weldsuite/emails: the exported templates rendered with minijinja, sendSystemEmail
  crates/desk-domain/   WeldDesk rules the desk modules share: webchat, assignment and the AssignmentRouter,
                        the inbox for writers outside it (inbox.rs, attributes.rs: WeldConnect's helpdesk steps
                        and the public API; list.rs: the inbox list and timeline pages),
                        the SLA engine (sla.rs, sla_calendar.rs), the helpdesk workflow engine (`workflow/`:
                        handlers, the desk.conversation-workflow job); tests/fixtures from
                        `pnpm rust:desk-workflow-fixtures` (helpdesk-workflow-worker on pglite) and
                        `pnpm rust:desk-sla-fixtures` (the TypeScript SLA engine)
  crates/know-domain/   WeldKnow's teamspace access rules (@weldsuite/know-domain/access) know and external-api
                        share; a workspace API key (no user) reaches open teamspaces only
  crates/host-domain/   WeldHost's DNS hosting, which host and external-api (and through it the MCP server's
                        DNS tools) share: the DNS host port and Hetzner's Cloud DNS behind it, writing a zone's
                        records (the DNS host first, then the zone's re-sync: records.rs, sync.rs), record locks,
                        the records WeldReach keeps, DNS over HTTPS
  crates/apps-domain/   WeldApps rules core-apps and external-api share: the user-apps request schemas and manifest,
                        scopes, reserved codes, and adopting first-party installs onto an official hosted app
  crates/merge-domain/  WeldMerge code merge and connect share (@weldsuite/merge-domain/installations): a GitHub App
                        installation recorded as a merge_connections row and in the master merge_provider_index,
                        its status and its removal
  crates/msgraph/       Microsoft Graph for the calendar sync: endpoints, scopes, time zone names, recurrence
                        patterns; makes no requests
  crates/outside-eu/    services outside the EU (ADR OPS-026): the one list of them (by company: where, what
                        data, what uses it), a workspace's opt-ins (workspace_settings.features.outsideEu), and
                        the check every call path makes on the EU edition (`require` in routes, `allowed` in jobs;
                        installed from EDITION in main.rs); routes in
                        modules/core-platform (`/api/outside-eu-services`), staff command `weldsuite admin outside-eu`
  crates/global-import/ the move from Global (ADR OPS-025): Global's master rows (`master::TABLES` says what moves and
                        why the rest doesn't), each tenant database copied at Global's migration level then migrated,
                        and its files; staff command `weldsuite admin import-global`; its database tests need
                        `WELDSUITE_TEST_DATABASE_URL`
  crates/dump/          WeldSuite's own logical dump format (ADR DATA-020): `weldsuite backup` and `restore` of a
                        whole install, `weldsuite workspace export|import` of one workspace (`rules.rs` says which
                        master rows go with a workspace and why the rest don't); its database tests need
                        `WELDSUITE_TEST_DATABASE_URL`
  crates/licence/       the install licence (ADR OPS-028): the `wsl1.` token, its Ed25519 check against the compiled-in
                        keys (src/keys.rs) and its state over time
  crates/legal-entities/ legal entities (@weldsuite/core-domain/legal-entities): per-entity access, the
                        legal_entity_context layer and record guard for books and hr, the core service
                        (entities, registrations, bank accounts, access) and its request schemas
  modules/external-api/ the public API at /v1 (external-api): key and app-token auth, licence gate, rate limit,
                        WeldApps' token grant, app storage and the CLI's developer API, and the object groups;
                        their Zod schemas and tables as data (schemas_gen.rs, tables_gen.rs)
  modules/mcp/          the MCP server at /mcp (mcp-server): the transport, JSON-RPC, OAuth bearer auth and rate
                        limit, the tool catalog generated from the deleted worker (catalog/), tool calls
                        into /v1 in process, present.rs (the worker's text answers), WeldApps' agent tools
  modules/<module>/     one crate per weld* module, mounted at its path prefix: modules/know,
                        modules/sign, modules/pass, modules/calendar, modules/crm, modules/flow,
                        modules/mail, modules/chat, modules/desk, modules/desk-widget (the
                        helpdesk widget API, at /public/helpdesk-widget), modules/stash (the WMS),
                        modules/commerce (WeldCommerce, Rust only: the catalogue, `/api/products`
                        included; tools/tables.mts writes its table descriptors),
                        modules/ads (WeldAds),
                        modules/social (WeldSocial),
                        modules/data (WeldData, and the welddata-enrich job),
                        modules/reach (WeldReach, with crates/reach-domain: campaigns, prospects,
                        the inbox, the send window, the warmup pool and network, MIME),
                        modules/hr (WeldHR and payroll, with crates/payroll-domain: the
                        Dutch and US engines, SEPA, NACHA, the loonaangifte, US forms, PDFs),
                        modules/call (WeldCall: Telnyx, the webhook),
                        modules/integrations (the integration workers: the bank feed and
                        GitHub App and CRM receivers, the GitHub and CRM sync jobs, the bank
                        feed and CRM due sweeps;
                        tests/fixtures: what the integration workers did, frozen),
                        modules/host (WeldHost, with crates/host-domain: Realtime Register,
                        Hetzner's DNS zones, the legacy Cloudflare Registrar, DNS over HTTPS,
                        the Realtime Register webhook),
                        modules/meet (WeldMeet, with crates/video-rooms: RealtimeKit and LiveKit
                        rooms, and LiveKit's webhook verification),
                        modules/panel (WeldPanel: projects and their secret keys, the registry
                        sync, queries and the lexicon on the analytics engine (`engine.rs`;
                        DataFusion over the panel store in bins/weldsuite/src/panel_sql.rs) with
                        the `PanelProject` state port (`project_state.rs`), the saved objects
                        (reports and their versions, dashboards and templates, cohorts, custom
                        events, computed properties, path rules, group types, annotations,
                        comments, metric trees, share links and their public `/public/panel/share`
                        routes, one file per group), root cause, metric tree values, usage (with
                        the overage settlement, `usage_settlement.rs`, the `panel-usage` job's
                        sweep over the collector's counters, `usage_sweep.rs`, and the owners'
                        usage notices, `usage_mail.rs`), AI summaries of
                        recordings on the install's AI (`panel_ai.rs`), the internal read API
                        (`internal_v1.rs`) and settlement route (`internal_usage.rs`), and the public
                        collector in `collector/`: the wire format, rows, URLs, user agents,
                        IP filters, the cookieless visitor id, the scripts, recordings and
                        snapshots, the server API, the rate limits),
                        modules/merge (WeldMerge: teams, issues, the pull request mirror and
                        its automation, GitHub through the App's tokens in crates/connect-domain
                        (with the install state and installation metadata), GitLab, Bitbucket
                        and Azure DevOps behind `providers/` (OAuth, tokens sealed with the
                        keyring, repository webhooks indexed in the master
                        `merge_provider_index`), two-way issue sync with GitHub and GitLab
                        (`issue_sync/`), the GitHub App's install flow and setup redirect
                        (`/public/merge/github/setup`, `installations` records an installation
                        for WeldConnect's callback too); review and merge as the member on all
                        four providers (`review/`), releases with notes written through the AI
                        Gateway's OpenAI-compatible endpoint (charged to the wallet with a
                        master database) and published to WeldKnow and by email, record links,
                        WeldChat subscriptions and cards (`chat/`, posted through
                        crates/chat-domain's `system_message`; the daily digest is
                        `weldsuite cron merge-digest-sweep` on the `merge_digest` due index),
                        and WeldConnect's `merge.*` actions and WeldAgent's tools on its internal router
                        (`across.rs`, `workflow_action`); its GitHub and provider event intake
                        answers the integration workers' webhooks in process, `MERGE_INTERNAL`),
                        modules/forms (WeldForms: the member routes, results, exports,
                        invitations, integrations, the respondent side at /public/forms, codes,
                        sessions and counters on the cache port, the forms.process-response job
                        and its steps, the reminder and digest sweeps; the engine is
                        crates/forms-engine),
                        modules/books (the WeldBooks ledger) and one crate per books area,
                        modules/books-sales, -purchases, -banking, -sales-tax, -reports and
                        -tax, with crates/books-domain (everything two areas or another module
                        share: tables, the posting engine, currency and FX, jurisdictions, the
                        sales tax engines, the invoice layouts, bank feeds, payroll posting;
                        stash and hr use it; plan in modules/books/PORTING.md), and
                        crates/digipoort (Logius Digipoort over WUS: the signed SOAP
                        deliveries and status reads behind VAT, ICP and the KvK jaarrekening),
                        modules/docs (WeldDocs; its rooms through the CollabRooms port and
                        the collab-rooms service, apps/tools/collab-rooms);
                        modules/sheets (WeldSheets; its rooms and the sheets engine the same way,
                        connected tables' definitions checked against catalogs/sheet-data.json);
                        modules/board (WeldBoard; its rooms and the board engine the same way,
                        link previews on public addresses only);

                        core is split over
                        modules/core-files (app-api files, folders, drive, search, storage),
                        modules/core-objects (WeldObjects, custom fields, object templates, grid views,
                        and asset sources: `/api/asset-sources` and the import of Microsoft Intune's
                        devices into the asset register, `asset_sources/`),
                        modules/core-team (team, roles, settings, legal entities, preferences, app catalog),
                        modules/core-platform (notifications, audit logs and audit log streams, appstore,
                        API keys, credits, dashboard, support, SSO, auth sessions), modules/core-apps (WeldApps and its
                        gateway, the CLI and desktop sign-in routes), modules/core-onboarding (signup:
                        /api/onboarding, the workspace.provision job, the identity sync, the deletion sweeps),
                        modules/core-signin (/api/sign-in: the backend of the platform's own sign-in
                        screens on an OIDC provider, as its login client; no TypeScript twin, ADR SEC-016),
                        modules/core-integrations (connect-api's integration routes as core functionality,
                        served whether or not WeldConnect is: /api/integrations (CRM sync, Google Calendar,
                        MCP servers), /api/connectors, /api/external-webhooks, /api/github-connections,
                        /api/workflow-integrations, the internal integration routes, WooCommerce's
                        app-auth callback and the Moneybird two-way sync's and bol's subscribers)
  deploy/helm/weldsuite the Helm chart (collabRooms: WeldDocs', WeldSheets' and WeldBoard's rooms, apps/tools/collab-rooms)
  docs/collab-rooms.md  how the collaborative rooms run on Kubernetes
  deploy/haraka/        the MX image (MAIL-010): Haraka with three plugins, the RCPT TO check, DMARC + Authentication-Results,
                        and the hand-off to the mail bucket and NATS
  deploy/sandbox/       WeldAgent's sandbox image (AI-012 phase 5): Python, Node.js, Chromium, an X desktop, and the agent
                        (agent/) crates/sandbox talks to; see "WeldAgent's sandbox" under "AI"
  deploy/kind/          the kind smoke test: Postgres (migrated by the chart's Job), Valkey, NATS, RustFS (S3), Restate, the chart, a signed request, a job, a message over SMTP
  deploy/hetzner/       OpenTofu for a cluster on Hetzner (Talos) and the install guide
  deploy/flux/          Flux GitOps for that cluster: CloudNativePG, NATS, Valkey, Restate, Zitadel, the app, and an
                        example cluster (WeldSuite's own clusters and runbooks are in its private deploy repository)
  deploy/validate.sh    checks the two above without a cloud account (CI: Rust · deploy config)
```

## Commands

From the repo root:

```bash
pnpm rust:catalogs     # re-export rust/catalogs/ (and the permission parity cases) from TypeScript
pnpm rust:emails       # re-export the system email templates (rust/catalogs/emails) and their render cases
pnpm rust:fmt          # format
pnpm rust:lint         # rustfmt --check + clippy, warnings are errors
pnpm rust:test         # tests
pnpm rust:deny         # licences, advisories, duplicate crates, sources (needs cargo-deny)
pnpm rust:payroll-fixtures      # re-export the payroll rule tables and the engines' vectors, for crates/payroll-domain
pnpm rust:desk-sla-fixtures     # re-export what the TypeScript SLA engine answers, for crates/desk-domain/tests/sla_parity.rs
pnpm exec tsx scripts/rust-realtime-parity.ts --bin rust/target/debug/weldsuite \
  --pg postgres://…/postgres --valkey redis://…   # the realtime gateway vs @weldsuite/realtime's clients, two pods
```

Or `cargo …` inside `rust/`. The pinned toolchain installs itself through rustup
on first use; `cargo install cargo-deny --locked` for the deny check.

The integration tests need throwaway services and are skipped without them:

| Variable | Service | Tests |
|---|---|---|
| `WELDSUITE_TEST_DATABASE_URL` | Postgres (a scratch database; its role creates databases for `weldsuite-migrations` and the CloudNativePG provisioner) | `weldsuite-db`, the flag table, the migration runner, the provisioner, the lakehouse (its SQL catalog) |
| `WELDSUITE_TEST_MASTER_URL`, `WELDSUITE_TEST_TENANT_URL` | Postgres with pgvector, built by `pnpm exec tsx scripts/rust-test-db.ts` from the journaled migrations | the SQL against the real schema |
| `WELDSUITE_TEST_VALKEY_URL` | Valkey (`redis://…`) | cache and pub/sub adapters, the lease; with the next two, `panel-writer` |
| `WELDSUITE_TEST_NATS_URL` | NATS with JetStream (`nats://…`) | event bus adapter; with the tenant URL, the consume end-to-end test; with Valkey and `WELDSUITE_TEST_DATABASE_URL`, `panel-writer` end to end; with Valkey and the tenant URL, `panel-state` (a workspace whose database is down); with `WELDSUITE_TEST_DATABASE_URL`, the writer lag `panel-maintenance` reads |
| `WELDSUITE_TEST_S3_ENDPOINT` (+ `_ACCESS_KEY_ID`, `_SECRET_ACCESS_KEY`) | an S3 store, e.g. `docker run -p 9000:9000 rustfs/rustfs:1.0.1` | S3 file store |
| `WELDSUITE_TEST_RESTATE_INGRESS`, `_ADMIN`, `_ENDPOINT_HOST` | a Restate server, e.g. `docker run -p 8080:8080 -p 9070:9070 --add-host=host.docker.internal:host-gateway restatedev/restate:1.7.14`, with `host.docker.internal` as the host it reaches the test on | Restate jobs adapter |
| `WELDSUITE_TEST_SMTP_URL` | an SMTP server, e.g. `docker run -p 1025:1025 axllent/mailpit:v1.31.6` (`smtp://127.0.0.1:1025`) | SMTP mail |
| `WELDSUITE_TEST_KEYCLOAK_URL` | Keycloak with the realm `bins/weldsuite/tests/fixtures/keycloak-realm.json` imported, e.g. `docker run -p 8180:8080 -v <that file>:/opt/keycloak/data/import/weldsuite-realm.json:ro quay.io/keycloak/keycloak:26.4 start-dev --import-realm` (`http://127.0.0.1:8180`); with `WELDSUITE_TEST_MASTER_URL` | `IDENTITY_PROVIDER=oidc` end to end (`bins/weldsuite/src/server/tests/keycloak.rs`) |
| `WELDSUITE_TEST_IMAPS`, `WELDSUITE_TEST_IMAP_PLAIN` | an IMAP server on implicit TLS and plain (`host:port`), e.g. `docker run -p 3993:3993 -p 3143:3143 -e GREENMAIL_OPTS="-Dgreenmail.setup.test.all -Dgreenmail.hostname=0.0.0.0 -Dgreenmail.users=warm1:secret1@alpha.test -Dgreenmail.users.login=local_part" greenmail/standalone:2.1.3` | IMAP adapter (`crates/adapters-oss/tests/imap_server.rs`) |

CI (`Rust · checks (test)`, the half of `Rust · checks` that runs `cargo test`) starts all of them.

## Parity fixtures

The Rust ports were checked against the TypeScript workers they replaced:
the conformance suite compared every route's answers, and the `rust:*-fixtures`
scripts recorded what the workers' engines did (hub consumers, mail-inbound,
the integration sweeps, WeldReach, the helpdesk workflows, WeldConnect's
engine). Those workers are deleted, so the recorded fixtures under each
crate's `tests/fixtures` (and the generated `*_gen.rs` and `catalog/` files of
external-api, mcp and panel) are frozen: they are the contract now, and a
behaviour change updates them by hand with its tests. The fixtures whose
TypeScript source still exists (the payroll engines, the desk SLA engine,
the permission cases, the email templates) are still regenerated by their
scripts.

## Queries

New queries go through the SeaORM entities of `crates/schema` (ADR DATA-019),
on the pools `weldsuite-db` already hands out:

```rust
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use weldsuite_db::orm;
use weldsuite_schema::tenant::people;

let person = people::Entity::find_by_id(id.to_owned())
    .filter(people::Column::DeletedAt.is_null())
    .one(&orm(&tenant.pool))
    .await?;
// The row as the API returns it: Drizzle's JSON shape, decided by the entity.
let json = person.map(serde_json::to_value).transpose()?;
```

Inside a transaction `atomically_with` opened, `OrmConn::new(tx)` makes its
connection a SeaORM one, so ORM statements commit or roll back with the SQL
around them (`crates/db/src/orm.rs`).

`clippy.toml` disallows `sqlx::query`, `query_as`, `query_scalar` and their
`_with` forms. The crates written before the entities allow them at their root
(`#![allow(clippy::disallowed_methods, reason = "not converted to the ORM
yet …")]`) and are listed in `crates/schema/tests/raw_sql.rs`:

- a new crate never gets that line, and the test fails if one does;
- converting a crate means dropping the line and its entry in the list, one
  module per PR;
- SQL that stays SQL (reports with CTEs and window functions, bulk `INSERT …
  SELECT` / `UPDATE … FROM`, the WeldPanel compiler) takes
  `#[allow(clippy::disallowed_methods, reason = "…")]` on its function, and
  the test requires the reason;
- tests, examples and benches may write SQL for their fixtures.

Until a crate is converted, a query a change touches anyway moves to the ORM
when that is easy; a new route in an old crate uses the ORM.

Converting a crate (one module per PR, `modules/know` with `crates/know-domain`
was the first):

| SQL | SeaORM |
|---|---|
| `select to_jsonb(t) …` + `js_row` | `Entity::find…().one/all`, then `serde_json::to_value(model)`: the entity serializes as Drizzle did |
| `jsonb_build_object(…)` of some columns | a `#[derive(FromQueryResult, Serialize)]` struct with `#[serde(rename_all = "camelCase")]` and `weldsuite_schema::js::*` on its timestamps, `.select_only().columns([…]).into_model()` |
| `insert …` | `Entity::insert(ActiveModel { …, ..Default::default() })`; `.exec_with_returning` for `returning`, `.exec_without_returning` otherwise |
| `on conflict do nothing` | `.on_conflict(OnConflict::new().do_nothing().to_owned())`: no target, so any unique index refuses the row (`on_conflict_do_nothing()` targets the primary key only) |
| `update … set col = case when $set then $v else col end` | `update_many()` with a `col_expr` only for the fields the body sent |
| `coalesce(max(x), -1)` | `.select_only().column_as(Column::X.max(), "max").into_tuple::<Option<i32>>()` |
| `x = any($1)` | `Column::X.is_in(list)`, with the list checked non-empty as before |
| `not exists (select …)` on a not-null column | `Column::X.not_in_subquery(Query::select()…)` |
| a join | `Entity::belongs_to(Other).from(…).to(…).into()` with `.join(JoinType::…, relation)` |
| `$1::timestamp` bound as text | a `PrimitiveDateTime` from `weldsuite_db::utc_now()` (UTC, milliseconds, as Drizzle wrote it) |
| a request body written whole (`insert … select … from jsonb_populate_record(…)`, generated per table) | `weldsuite_db::record::JsonTable::of::<Entity>()`: the statements come from the entity's columns, Postgres still converts the values (desk's `Table`) |
| a paged list over such a table (`select to_jsonb(t) … where … order by created_at desc, id desc limit …` and its `count(*)`) | `JsonTable::select()` plus its conditions, order and limit, read with `JsonTable::rows` and `JsonTable::count`; filters are typed conditions on the entity (`fn(String) -> Condition`), shared columns by name through `JsonTable::column` (desk's `crud::fetch`) |
| `select … filter (where …)`, `extract(epoch …)` | the columns themselves, worked out in Rust (`CASE` inside `Func::min` for a filtered aggregate) |
| `metadata->>'key'`, `jsonb || jsonb`, `ILIKE`, `@>` | `PgExpr::cast_json_field`, `PgExpr::concat`, `PgExpr::ilike`, `PgExpr::contains`, called by path |
| a statement that has to stay one (a claim with its children, a read-and-clear, a bulk upsert that merges) | SQL, with `#[allow(clippy::disallowed_methods, reason = "…")]` on its function and its error through `weldsuite_db::orm_error` |

A domain error that held `sqlx::Error` holds `sea_orm::DbErr`; callers that
turned it into their own 500 keep the same response. SQL that stays in a
converted crate, or a call into a crate not converted yet, reports through
`weldsuite_db::orm_error`, so the crate has the one error type, and
`weldsuite_db::is_unique_violation` and `pg_constraint` see through it. The
module's tests are the check that nothing changed.

Don't import `sea_orm::ExprTrait` or `PgExpr` at the top of a module: they are
implemented for everything that converts into a value, so
`serde_json::Value::is_null`, `str::eq` and `Vec::contains` resolve to them
instead. Call them by path (`sea_orm::ExprTrait::eq(expr, value)`) or import
them inside the one function that needs them.

## Migrations

The schema is the entities in `crates/schema` (ADR DATA-019). To change it,
edit them and, once a person has approved the migration, generate it:

```bash
pnpm db:generate --name add_ticket_priority          # tenant
pnpm db:generate:master --name add_workspace_region  # master
pnpm db:generate --name backfill_x --custom          # empty file for hand-written SQL
```

The generator (`weldsuite-schema generate`, `crates/schema/src/generate.rs`)
diffs the newest snapshot in `migrations/<database>/meta` against the one the
entities build, and writes `NNNN_<name>.sql`, its snapshot and the journal
entry, keeping the newest five snapshots. Its differ (`diff.rs`) writes what
drizzle-kit 0.30 wrote, statement for statement: `tests/differ.rs` replays
drizzle-kit's output for all 252 migrations whose snapshots git still has
(`scripts/rust-differ-fixtures.ts` recorded them). It refuses a drop, a type
change (a varchar getting longer aside), a dropped enum value or `SET NOT
NULL` without `--allow-drop`, anything `CONCURRENTLY`, a table, column, enum
or view that disappears while another appears (it never guesses a rename),
and what the schema doesn't use (schemas, sequences, row-level security,
identity columns, changing a generated column): write those as `--custom`.
`tests/snapshot.rs` fails while the entities and the newest snapshot
disagree, or a `.sql` file isn't journaled.

`weldsuite migrate` applies the journaled SQL (`migrations/{master,tenant}`)
to the master database and to every active workspace's tenant database.
`crates/migrations/build.rs`
embeds the SQL in the binary, so an image carries exactly the migrations its
code was built for and needs no Node (the image build copies their SQL and
journals from the repo root, its context; `rust/Dockerfile.dockerignore`
leaves the snapshots out). Global's deploy no longer migrates its databases:
they stay at the last migration drizzle-kit generated and get the rest from
`weldsuite migrate` when they move into the EU install. It is the TypeScript runners' twin: the master as
`pnpm db:migrate:master` does it (`drizzle.__drizzle_migrations`), each tenant
as `apps/tools/migrate-databases` does it (`public.__drizzle_migrations`), with
the same rows, the same one-transaction run, the same tenant selection and
move skipping, `--dry-run`, `--only <id>`, `--check-journal` and
`--apply-skipped`; a database either runner migrated is up to date for the
other. Additions: `--concurrency <n>`, and a transaction-scoped advisory lock
so two Rust runners on one database take turns. The Helm chart runs it as a
`pre-install,pre-upgrade` hook Job with the server's image, Secret and
environment (`migrations.*` values), so pods of a release only start on a
schema that release was built for; the kind smoke test builds its databases
that way.

```bash
DATABASE_URL_MASTER=postgres://… DATABASE_ENCRYPTION_KEY_V2=… weldsuite migrate --dry-run
weldsuite migrate --master --tenants --concurrency 4
weldsuite migrate --tenants --only ws_123 --check-journal
```

## Backups and workspace moves

WeldSuite's own logical dump format (ADR DATA-020, `crates/dump`): per
database, table by table, the rows as `COPY`'s text format, gzipped in parts
of up to 32 MiB, with a `manifest.json` written last that names the release,
each database's migration tag, and every table's columns, row count and
SHA-256. No `pg_dump` (the image is distroless) and no tie to a Postgres
major version. A dump goes to a target: `s3:<prefix>` (the install's private
bucket), `s3://<bucket>/<prefix>` (another bucket on `S3_ENDPOINT`) or a
folder.

- `weldsuite backup [--to <target>] [--concurrency <n>]`: the master
  database and every placed workspace's database (suspended ones too), each
  in one repeatable-read snapshot, into `backup-<UTC time>/`. A workspace
  whose database is being moved is left out with a warning; one that fails
  is listed in the manifest and the command exits 1. `--list` lists the
  dumps. `BACKUP_TARGET` is the default target.
- `weldsuite restore --from <target> [--dump <id>] --check|--yes`: into an
  empty install of the same release. Refused (exit 3) when the install has a
  workspace, when its master database is at another migration than the
  backup's, or when both releases are known and differ. The master database
  loads in one transaction, keeping the install's shards, database moves
  and `install.*` settings; each workspace's database is made again on
  `TENANT_SHARDS` at the backup's level for it, loaded, migrated to this
  release and marked ready. A workspace that fails, or whose database the
  backup lacks, is left `failed` with the reason. One database at a time by
  default: a new tenant database is migrated in one transaction holding
  about 8,700 locks, so `--concurrency <n>` above 1 needs room in the lock
  table (`max_locks_per_transaction` × `max_connections`; the bundled
  Postgres's 300 connections fit two). A database nothing has migrated yet
  is backed up at the start of the journal and migrated from there.
- `weldsuite workspace export <workspace> --to <target> --as <staff> --reason
  <text>`: one workspace (id, slug or organization id). It is soft-locked
  (read-only) first and the export waits `--settle` seconds (default 300,
  the servers' workspace cache) before it reads its tenant database, its
  master rows (`crates/dump/src/rules.rs`, database placement left out) and
  its files under `workspaces/<id>/` and `workspaces/<org>/` in both
  buckets. `--keep-locked` leaves it read-only (a move for good),
  `--no-lock` reads it live.
- `weldsuite workspace import --from <target> --as <staff> --reason <text>
  [--slug <slug>] [--no-invite]`: refused for an id this install has, a
  taken slug, or an export from a newer release. Makes the workspace's
  organization at the identity provider (the old one when the provider is
  shared), adds its master rows (plan mapped by id, then slug), makes its
  database at the export's level, loads and migrates it, puts its files back
  and invites every member again by email; their rows stay pending until
  they accept. Records keep the old install's user ids for who did what.

The chart runs `weldsuite backup` as a `pre-upgrade` hook Job (weight -10,
before the migrate Job at 0 and before the migrate init container of
`bundle.postgres`), on by default (`upgrade.backup.*`; off on EU, which has
CloudNativePG's continuous backups). Helm's `--timeout` covers it and the
migrations together. Dumps hold no keys: encrypted columns stay encrypted,
so a restore or import needs the source install's
`DATABASE_ENCRYPTION_KEY`(`_V2`) and `WELDPASS_ROOT_KEY`. A dump is
consistent per database, not across them.

```bash
kubectl -n weldsuite exec deploy/weldsuite -- weldsuite backup --to s3:backups
kubectl -n weldsuite exec deploy/weldsuite -- weldsuite restore --from s3:backups --check
kubectl -n weldsuite exec deploy/weldsuite -- weldsuite workspace export acme --to s3:exports --as you@example.com --reason "moving to the new install"
```

## Staff work

On the Kubernetes editions staff work two ways, both checked against the
install's staff list (ADR SEC-014): the admin console (`apps/web/admin`, its
Node build in the chart's `admin` values, ADR FE-018), and `weldsuite admin`
commands in a server pod through the cluster's API, for the first superadmin,
scripts and the self-hosted operator. The commands' rules and writes are in
`crates/staff-domain`, their arguments and output in
`bins/weldsuite/src/admin.rs`.

- **`staff`**: the install's staff list, master `admin_users`. Every change
  names the person acting (`--as <email>` or `WELDSUITE_ACTOR`), who must have
  an active row; a `viewer` only reads, and only a `superadmin` changes the
  list. The first superadmin is added without `--as` while the list is empty.
  A row names two accounts of the person (ADR SEC-018): `staff add` fills
  `user_id` with their platform account, for the WeldApps review gate (one
  with that email that is in a workspace; adding them again catches up), and
  the admin console fills `console_subject` with their staff account on their
  first sign-in there.
- **`access`**: workspaces' access to apps on request only, WeldReach
  (ADR REACH-003): `list`, `show`, `approve`, `reject`, `suspend`, `unsuspend`,
  `revoke` and `limits`, with the console's rules (the table is in
  `crates/staff-domain/src/access.rs`). Approving also installs the app in the
  workspace's database and emails the requester; rejecting emails the
  reason (`SMTP_URL`, with `PLATFORM_URL` for the links). What can't be done
  is printed as a warning.
- **`billing`**: plan billing on Mollie (ADR BILL-014, "Plan billing"):
  `show` (plan, seats, period, the Mollie account, the latest charges and
  invoices), `comp` and `uncomp` (BILL-011's complimentary plan, with
  `--plan`, `--seats`, `--until`), `refund <bpy_…|tr_…> [--amount <cents>]`
  through Mollie (the credit note is made in WeldBooks, in the issuer
  workspace) and `retry-now` (charge a past-due workspace's open charge
  again). `bins/weldsuite/src/admin_billing.rs`.
- **`outside-eu`**: a workspace's services outside the EU (ADR OPS-026,
  `crates/outside-eu`): `list`, and `on`/`off` with
  `--service <id>[,<id>…]`. `on --via move` records an integration the
  workspace had connected on Global before it moved (OPS-025 decision 6).
  The switch lives in the workspace's own database
  (`workspace_settings.features.outsideEu`), so it and its audit row are two
  writes. `bins/weldsuite/src/admin_outside_eu.rs`.
- **`weldpass`**: WeldPass's root keys, for one workspace or all of them:
  `status` (how many vault keys each root-key version wraps), `rewrap` (every
  project and vault key under the newest key: the rotation, once
  `WELDPASS_ROOT_KEY_V2` is set on the server) and `backfill-checksums`
  (pre-HMAC secret checksums rewritten as keyed ones). Each workspace it
  changes gets an audit row. It needs the server's `WELDPASS_ROOT_KEY` (and
  `_V2`), which a server pod has. `bins/weldsuite/src/admin_weldpass.rs`,
  `modules/pass/src/rotation.rs`.
- **`flags`**: feature flag overrides, master `feature_flag_overrides`
  (what `FEATURE_FLAGS=master-db` reads): `list [--workspace <ws>]` shows
  each catalog flag's default, the value for everyone and the workspace's;
  `set <key> <value>` and `unset <key>`, for everyone or with
  `--workspace`, check the key and the value against the catalog
  (`rust/catalogs/feature-flags.json`) as the console does.
  `crates/staff-domain/src/flags.rs`.
- **`apps`**: the apps installed in a workspace
  (`workspace_installed_apps` in its database): `list <ws>`, and
  `enable|disable <ws> --app <code>`. Enabling installs the app as the App
  Store does (or turns it back on with its settings); disabling keeps the
  row. Apps on request only (WeldReach) go through `access approve`. The app
  and its audit row are two writes. `crates/staff-domain/src/apps.rs`.
- **`workspaces`**: `list [--search] [--status active|suspended|scheduled|deleted]
  [--limit]`, `show <ws>` (plan, members, billing, where the database
  lives, a move in progress, deletion), `suspend <ws>` (`is_active` off:
  requests refused, crons and `weldsuite migrate` pass it by) and
  `unsuspend <ws>`, which first migrates its database to this release,
  since `weldsuite migrate` skipped it. A workspace scheduled for deletion
  is unsuspended only with `--cancel-deletion`, which clears the schedule
  as the console's "cancel deletion" does. Servers cache a workspace for
  five minutes, so a suspension reaches every pod within that time.
  `crates/staff-domain/src/workspaces.rs`; the three areas' arguments are
  in `bins/weldsuite/src/admin_platform.rs`.
- **`analytics snapshot <ws>`**: the app analytics history's starting
  snapshot (ADR EVT-023). The `analytics` subscriber records entity events
  from the day it starts, so a record made before then and not changed
  since has no state in `analytics.entity_events_v1`; this writes one row
  with action `snapshot` per live record of the workspace (event id
  `snapshot:<type>:<id>`, source `system`, the allow-listed fields only), so
  trend charts start from a known state. Run it once per workspace, by hand,
  soon after recording starts; never from a cron (no tenant fan-out on a
  timer). Which table holds each entity type's records, and why the other
  catalog types have no snapshot, is `crates/analytics/src/snapshot/tables.rs`;
  a page reads only a record's id and the columns the allow-list keeps,
  never names or text. Throttled: 500 records a page by id
  (`--page-size`), 100 ms between pages (`--pause-ms`), a commit per
  50,000 rows, appended without a stream sequence so the subscriber's fenced
  commits carry on. Each run records the types it finished in its audit
  row; a later run passes them by, so a run that stopped resumes with the
  rest, and `--types opportunity,lead` adds types mapped later. `--again`
  writes finished types again; `--dry-run` counts the rows. It needs the
  history's store (`S3_BUCKET_PANEL` and the `S3_*` settings, as
  `weldsuite consume` has them). `bins/weldsuite/src/admin_analytics.rs`.
- **`import-global`**: the move from Global (ADR OPS-025, plan
  `retire-global-edition.md`, phase 4), in steps that can each run again:
  `check` (what moves, what stays, and what stops it; writes nothing),
  `master` (the master rows in one transaction, plans mapped with
  `--plan <global>=<install>`, then a billing account with no payment method
  for each paid workspace), `tenants` (each database made on a shard at the
  migration level Global's has, every row copied in one transaction,
  migrated, its services outside the EU switched on and the workspace made
  ready, recorded as an `import_global` row of `workspace_database_moves`),
  `files --from <R2 bucket> --to <bucket>` (keys unchanged) and `verify`
  (counts on both sides). It reads Global through `GLOBAL_DATABASE_URL_MASTER`
  (read-only credentials), `GLOBAL_DATABASE_ENCRYPTION_KEY[_V2]`,
  `GLOBAL_NEON_API_KEY` and `GLOBAL_S3_*`; `--help` lists them.
  `crates/global-import`, `bins/weldsuite/src/admin_import_global.rs`.
- Every change needs `--reason`, runs in one transaction with its row in
  `admin_audit_events` (`actor_user_id` `cli`), refusals included, and
  `--dry-run` shows it without writing. `--json` prints JSON.

```bash
kubectl -n weldsuite exec deploy/weldsuite -- weldsuite admin staff add you@weldsuite.org --role superadmin --reason "first superadmin"
kubectl -n weldsuite exec deploy/weldsuite -- weldsuite admin access list --status requested
kubectl -n weldsuite exec deploy/weldsuite -- weldsuite admin access approve acme --as you@weldsuite.org --reason "B2B, own customer list"
kubectl -n weldsuite exec deploy/weldsuite -- weldsuite admin access limits acme --max-mailboxes 20 --as you@weldsuite.org --reason "launch"
kubectl -n weldsuite exec deploy/weldsuite -- weldsuite admin flags set weldreach-sending false --workspace acme --as you@weldsuite.org --reason "bounce spike"
kubectl -n weldsuite exec deploy/weldsuite -- weldsuite admin workspaces suspend acme --as you@weldsuite.org --reason "unpaid since March"
kubectl -n weldsuite exec deploy/weldsuite -- weldsuite admin analytics snapshot acme --as you@weldsuite.org --reason "history start" --dry-run
kubectl -n weldsuite exec deploy/weldsuite -- weldsuite admin analytics snapshot acme --as you@weldsuite.org --reason "history start"
```

The module's gate caches a workspace's status for 60 seconds per pod, so a
decision reaches requests within a minute; WeldReach's sending reads the
master database on every batch. Not there yet (SEC-014's other areas): the
app catalog's flags and plans, which are still SQL.

## Licence

A self-hosted install runs without a licence as the **community edition**:
every module, any number of users, nothing switched off. A licence (ADR
OPS-028) is an offline, Ed25519-signed token, `wsl1.<payload>.<signature>`,
that adds the support tier and the LTS entitlement and holds the install to
its seats and modules. It never phones home. `crates/licence` parses and
verifies it; the public keys it trusts are compiled in
(`crates/licence/src/keys.rs`), so a release build trusts only WeldSuite's
own keys.

- **States**: `community` (no licence), `valid`, `grace` (expired at most 30
  days ago: everything still works, the platform shows a banner), `expired`
  (past the grace: every workspace is read-only, `WORKSPACE_READ_ONLY` with
  reason `install_licence_expired`, until a renewed licence is applied) and
  `invalid` (malformed, signed by an unknown key, tampered with, or not valid
  yet: refused).
- **Where it comes from**: `WELDSUITE_LICENCE` (the chart's
  `licence.existingSecret`, a Secret you manage, key `licence.key`) wins;
  otherwise the token `weldsuite licence apply` stored in the master
  `system_settings` (`install.licence`). `serve` refuses to start on a token
  it doesn't accept, from either place, and reads a stored one again every
  minute.
- **What it holds the install to**: the licence's modules narrow every
  workspace's apps (`compute_workspace_restrictions`), so `/api`, `/v1` and
  `/mcp` answer `APP_NOT_LICENSED` for the rest and `/config.json` leaves
  them out of `modules`; its seats cap the active members across the install:
  past the cap new invitations are refused, nothing turns read-only.
  `/config.json`'s `licence` (state, expiry, read-only date, days left) drives
  the platform's banner.
- **`weldsuite licence`** in a server pod: `show [--json]`; `apply <token>` or
  `apply --file <path>` (`-` reads standard input) and `remove`, each with `--as <email>` (an active,
  non-viewer staff member), `--reason` and `--dry-run`, audited in
  `admin_audit_events` (`install.licence.apply`, `install.licence.remove`).
  The admin console's Licence page does the same through the server's
  `/internal/licence` (`OUTBOUND_ADMIN_SECRET`). Both refuse while
  `WELDSUITE_LICENCE` is set: change the Secret instead. `weldsuite doctor`
  prints the licence's state.

```bash
kubectl -n weldsuite exec -i deploy/weldsuite -- weldsuite licence apply --file - --as you@example.com --reason "2027 renewal" < licence.txt
kubectl -n weldsuite exec deploy/weldsuite -- weldsuite licence show
```

**Issuing** is `bins/weldsuite-licensor`, which is not in the image: `issue`
signs on a hardware token through its PKCS #11 library (`CKM_EDDSA`, an
Ed25519 key pair), `inspect` shows what a token says and who signed it, and
`pubkey` prints the key's public half as the line for `keys.rs`. Its
`--key-file` signs with a raw seed, for tests only, and refuses a key id the
build trusts.

```bash
cargo run -p weldsuite-licensor -- pubkey --kid weldsuite-2027-1 \
  --pkcs11-module /usr/lib/x86_64-linux-gnu/libykcs11.so --key-label "Private key for Digital Signature"
cargo run -p weldsuite-licensor -- issue --kid weldsuite-2027-1 --customer "Acme B.V." \
  --seats 50 --modules weldcrm,welddesk --support priority --lts --expires 2028-01-01 \
  --pkcs11-module /usr/lib/x86_64-linux-gnu/libykcs11.so --key-label "Private key for Digital Signature" > licence.txt
cargo run -p weldsuite-licensor -- inspect --file licence.txt
```

**Trusting a new key** (the first production key, or a rotation) is one line
in `crates/licence/src/keys.rs`, the output of `pubkey`; keep the old key's
line while licences signed with it are in use. The test key
(`weldsuite_licence::testing`, feature `test-key`) is only in tests.

## Running it

```bash
docker build -f rust/Dockerfile -t weldsuite:dev .                                       # from the repo root: the server and the platform SPA
docker build -f rust/Dockerfile --target sign-portal -t weldsuite-sign-portal:dev .     # the WeldSign signer portal (Node, ADR FE-017)
docker build -f rust/Dockerfile --target collab-rooms -t weldsuite-collab-rooms:dev .   # WeldDocs', WeldSheets' and WeldBoard's rooms (Node, docs/collab-rooms.md)
docker build -f rust/Dockerfile --target pay-portal -t weldsuite-pay-portal:dev .       # WeldBooks' public invoice and quote page (Node, ADR BOOKS-014)
docker build -f rust/Dockerfile --target meet-portal -t weldsuite-meet-portal:dev .     # WeldMeet's guest page, meet.<domain> (Node)
docker build -f rust/Dockerfile --target booking-portal -t weldsuite-booking-portal:dev .  # WeldCalendar's public booking page, book.<domain> (Node, ADR CAL-006)
docker build -f rust/Dockerfile --target docs -t weldsuite-docs:dev .                   # the help site, apps/web/docs (Node)
docker build -f rust/Dockerfile --target api-docs -t weldsuite-api-docs:dev .           # the API docs, apps/web/api-docs (Node)
docker build -f rust/Dockerfile --target storefront -t weldsuite-storefront:dev .       # WeldCommerce's online store renderer (Node, ADR COM-015), behind the storefront edge
docker build -t weldsuite-haraka:dev rust/deploy/haraka                                # the MX (MAIL-010)
rust/deploy/kind/smoke-test.sh     # kind + Postgres + Valkey + NATS + RustFS + Restate + the chart; a signed request through the pipeline, a job through Restate, the SPA, the portal, inbound mail over SMTP
rust/deploy/kind/upgrade-test.sh   # the newest release installed into kind, then upgraded to weldsuite:dev and this chart (FROM=X.Y.Z picks the release)
```

Built images for the test clusters: the "Rust images" workflow
(`.github/workflows/rust-images.yml`) pushes seventeen images,
`ghcr.io/weldsuite/weldsuite` and `weldsuite-sign-portal`, `-forms-portal`,
`-storefront`, `-pay-portal`, `-present-portal`, `-meet-portal`,
`-booking-portal`, `-bound-portal`, `-docs`, `-api-docs`, `-admin`,
`-collab-rooms`, `-haraka`, `-sandbox`, `-scanner` and `-call-worker`, for
linux/amd64, tagged `sha-<12 characters of the commit>`, on every push
to `main` or a `deploy/*` branch that changes what the images are built
from. After a build of `main`, "Rust images arm64"
(`.github/workflows/rust-images-arm64.yml`) adds linux/arm64 to the same tags,
in a run of its own that production does not wait for. A busy `main` skips some
builds there; a release needs both platforms, so run it by hand with the
build's tag first if its arm64 images are missing. A push to `main` also moves the tag `main` and publishes the chart as
`<base>-main.<run>`; the EU test cluster follows the newest one. Every image
and chart is signed, and every image carries an SBOM and build provenance
("Verifying an image"). Production and self-hosted installs run releases: the
"Rust release" workflow (`.github/workflows/rust-release.yml`) promotes one
of those builds, a commit on `main`, to a version, `X.Y.Z`, with the same
image digests and the chart of the same commit ("Releases" below, and
`deploy/hetzner/README.md`, "Releases").

The image carries the platform SPA, in
`/srv/spa`, and the server serves it for every path its routes don't answer
(`bins/weldsuite/src/spa.rs`): `index.html` for client routes (revalidated),
hashed `/assets/*` cached for a year and precompressed (`.br`, `.gz`), the
build's `_headers` rules, an earlier release's asset from the bucket for a tab
still open on it (`bins/weldsuite/src/spa_archive.rs`), a 404 for a missing
one. `/api`, `/public`,
`/config.json` and the probes keep precedence, so the platform and its API
share one origin and the app finds the API through `/config.json`
(`"backend": "rust"`). The build context is the repo root, trimmed by
`rust/Dockerfile.dockerignore`.

WeldCommerce's online store (storefronts plan, ADRs COM-015 to COM-018): the
server answers shop hosts on a second listener, the storefront edge
(`STOREFRONT_LISTEN`), and serves the renderer's `/public/storefront`; every
`STOREFRONT_*` setting is listed in `bins/weldsuite/src/storefront.rs`, and
the chart's `storefront:` values set them.

`weldsuite cron <job>` runs one scheduled job and exits, with the same
environment (the chart's CronJobs, `cron.jobs` in its values): `sign-lifecycle`
every 15 minutes, `desk-sla-sweep` every minute (WeldDesk's SLA warnings
and breaches), `desk-report-sweep` every minute (WeldDesk's scheduled report
emails), `asset-import-sweep` every minute (one bounded step of a device
import that is due: desk-api's sweep on Global, core-objects' code here),
`reach-send-sweep` every minute (WeldReach's sends: queued
on NATS for `weldsuite consume`'s `reach-send` with `REACH_SEND_QUEUE=nats`,
which the chart sets with `consume.enabled`, else sent by the job itself),
`reach-reply-sweep` every five minutes (WeldReach's reading of the replies in
connected mailboxes, over IMAP),
`reach-warmup-sweep` hourly (WeldReach's warmup progress),
`reach-warmup-dispatch` every minute,
`reach-warmup-plan` every 30 minutes and `reach-warmup-daily` at 02:30 UTC
(WeldReach's warmup network; the dispatch queues on NATS for
`weldsuite consume`'s `reach-warmup-send` and `reach-warmup-engage` with
`REACH_WARMUP_QUEUE=nats`, which the chart sets with `consume.enabled`, else
sends and engages itself), `identity-sync` every minute (the identity provider's
changes into the databases),
`workspace-deletion` daily (with `UNUSED_FREE_DELETION`, the unused Free
workspaces of private people too), `workspace-teardown` hourly,
`storage-upload-sweep` daily (the pieces of large uploads nobody finished within the
seven days they can be resumed; the file buckets only),
`storage-notices` hourly (workspaces whose storage fills up, told at 80% and 95%: the
members on a plan for private people, whose new mail is also deferred while it is over
110%, or full for 30 days, until there is space again, and the owners and admins on a
plan for work, looked at only while an upload left it at 80% or more),
`domain-auto-renew` daily (off: WeldHost's renewals charge through Stripe,
which stays with Global), `workflow-schedules` every minute (WeldConnect's
scheduled runs, started on Restate; skipped without `RESTATE_INGRESS_URL`) and
`bank-feed-due` every 15 minutes (WeldBooks' bank feeds due a sync; nothing while
books is not served), `books-peppol` every 5 (WeldBooks' e-invoices over Peppol to send
again, ask after or fetch; nothing without an access point), `connector-catchup` every 15 minutes and `moneybird-push`
every 5 (WeldConnect's connectors; nothing while connect is not served), and
`merge-digest-sweep` hourly (WeldMerge's daily WeldChat digests over the `merge_digest`
due index; nothing while merge is not served), `merge-security-sweep` hourly at :20
(WeldMerge security scanning's rematches and rescans over the `merge_security` due
index; nothing while merge is not served or scanning is not configured),
`mail-outbound-ledgers` every 5
minutes (WeldMail's outbound ledgers' alarms; skipped without `VALKEY_URL`),
`panel-usage` every 5 minutes (WeldPanel's events and recordings the collector
counted in Valkey, settled into `panel_usage_monthly` with the overage charged
where plans are billed, the quota state and the plan's replay tier for the
collector, as the `PanelUsage` objects' alarms do on Global, and the usage
notices mailed to the owners; skipped without `VALKEY_URL`),
`calendar-replan` daily at 04:00 UTC, `flow-file-purge`, `flow-approval-due`
and `flow-benefit-measure` daily at 03:30 UTC, as on Global,
`drive-trash-purge` daily at 03:40 UTC and `mail-trash-purge` daily at 03:50 UTC
(WeldDrive's trash, and WeldMail's Trash, Spam and deleted mail, after 30 days,
over the `drive_trash_purge` and `mail_purge` due index; the mail one is skipped
without `S3_BUCKET_MAIL`), `mail-follow-ups` every minute (WeldMail's "remind me if
nobody replies" reminders, over the `mail_follow_up` due index), `outlook-mail` every 5
minutes (mailboxes connected at Outlook are read again, over the `outlook_mail` due
index; nothing without the Microsoft app),
`crm-signals-sweep` daily at 03:55 UTC (WeldCRM's Inbox: signals nobody handled
expire, handled ones go after 90 days, over the `crm_signals` due index),
`flow-digest-sweep` hourly (WeldFlow's daily task digest at each workspace's
send hour, from the master `digest_schedules` and the `flow_digest` due index;
skipped without `SMTP_URL`),
`forms-reminders` and `forms-digest` every 15 minutes (WeldForms' invitation
reminders and daily response digest over the `forms_reminders` and
`forms_digest` due index; nothing while forms is not served), and
`panel-schedule` every 10 minutes (WeldPanel's alerts, scheduled reports and
raw exports that the master `panel_schedule_registry` lists as due, opening
only those workspaces' tenant databases, as panel-api's cron does; mail goes
out as system mail, Slack webhooks and the customers' S3 stores over a client
that connects to public addresses only; and the custom collector domains
still pending, whose cert-manager `Certificate` and `Ingress` it creates once
their CNAME points at the collector host, with `PANEL_CUSTOM_DOMAINS` below;
nothing while panel is not served), and `certificate-renewals` daily (warns a
workspace's admins when cert-manager can't renew the certificate of one of its
own host names; nothing while custom domains are off). The server reads
environment variables only (`bins/weldsuite/src/config.rs`).
At start it logs a "Global default" warning for every setting still on a value
that assumes the Global edition (`global_defaults` in `config.rs`: no
public URL, public objects on Global's bucket host, mail from
`mail.weldsuite.eu` without `SYSTEM_EMAIL_FROM`, no video service); an EU or self-hosted install should
log none.

| Variable | |
|---|---|
| `DATABASE_URL_MASTER` | master database (required) |
| `PUBLIC_URL` | the install's public origin (`https://weldsuite.example.com`). The chart's `config.publicUrl` sets it and fills each URL setting that names this host and isn't in `extraEnv`: `PUBLIC_APP_URL`, `APP_URL`, `PLATFORM_URL`, `APP_API_PUBLIC_URL`, `PUBLIC_API_URL`, `CONNECT_API_URL`, `CONNECTOR_WEBHOOK_BASE_URL`, `WEBHOOK_BASE_URL`, `PANEL_COLLECTOR_URL` (`PUBLIC_URL_SETTINGS` in `config.rs`). Unset, links in mail name the hosted EU install's `*.weldsuite.eu` hosts, and OAuth redirects and webhook registrations Global's `*.weldsuite.org` aliases, where providers have them registered. `PUBLIC_APP_URL` is also the platform WeldSign's mail links to. Every push names the install in its data's `server`: `PLATFORM_URL`, else `PUBLIC_URL`, else `PUBLIC_APP_URL` (the mobile apps ignore a tap on another server's notification; unset: no `server`, as on Global) |
| `AUTH_PROVIDER` | optional, `oidc` only (ADR SEC-012): sign-in is OIDC only since Clerk sign-in was removed with the Global edition (ADR OPS-025). `clerk` is refused at start |
| `OIDC_ISSUER`, `OIDC_AUDIENCE` | both required (the server does not start without them): the issuer (`iss`, and where discovery reads `/.well-known/openid-configuration`) and the accepted audiences, comma separated (Zitadel: the project id) |
| `OIDC_ORG_CLAIM` | the claim naming the session's organization (default `urn:zitadel:iam:org:id`; Zitadel's project-roles claim works too). Its value is matched against `workspaces.clerk_org_id`, which holds the provider's organization id on Kubernetes, or `workspaces.id` |
| `OIDC_JWKS_URL`, `OIDC_WEB_CLIENT_ID` | fetch the keys here instead of through discovery; the platform's PKCE client id for `/config.json` (both optional) |
| `OIDC_MOBILE_CLIENT_ID`, `OIDC_DESKTOP_CLIENT_ID`, `OIDC_EXTENSION_CLIENT_ID` | the mobile apps', the desktop app's and the WeldPass browser extension's public clients for `/config.json` (`mobileClientId`, `desktopClientId`, `extensionClientId`; optional). The extension signs in from its service worker with `https://<extension id>.chromiumapp.org/` redirects (ADR PASS-009); without its client it can't sign in. The desktop app signs in through the system browser with the loopback redirect `http://127.0.0.1/callback` on any port (RFC 8252, `apps/desktop/docs/auth-handoff.md`); without its client it signs in inside its window with the web client |
| `OIDC_WORKSPACE_SOURCE` | `claim` (default; `header` with `IDENTITY_PROVIDER=weldid` or `oidc`, which refuse `claim`): the workspace is the token's `OIDC_ORG_CLAIM`. `header`: membership mode (self-hosted plan E1): the provider only authenticates, every request names its workspace in `X-Weld-Workspace` (`workspaces.id`, its slug or its organization id), and the user must be an active member in the master `user_workspaces` (`crates/db/src/membership.rs`; no header: `ORG_REQUIRED`, not a member: 403). The realtime gateway's sockets, which a browser can't give headers, name it in `?workspace=` and are checked alike (`crates/realtime`). `/config.json` then sends provider-neutral scopes, `audienceScope`, `organizationScope` and `orgClaim` `null` (unless the next row's settings say otherwise), and `workspaceSource: "header"`; `GET /api/workspaces` needs no workspace and names each by `workspaces.id` |
| `OIDC_SCOPES`, `OIDC_AUDIENCE_SCOPE`, `OIDC_ORGANIZATION_SCOPE`, `OIDC_ACCOUNT_URL` | what `/config.json` tells the platform, the mobile apps and the desktop app to ask for (self-hosted plan E2, `public_auth.rs`); unset, the mode's defaults above. `OIDC_SCOPES`: every scope, space or comma separated, `openid` among them (default `openid profile email offline_access`, plus Zitadel's roles scope in claim mode). `OIDC_AUDIENCE_SCOPE`: the scope that puts the API in the access token's `aud`, `{audience}` standing for `OIDC_AUDIENCE`'s first value (Microsoft Entra ID: `api://{audience}/access_as_user`), or `none`. `OIDC_ORGANIZATION_SCOPE`: claim mode only, with `{orgId}` for the workspace's organization, or `none`. `OIDC_ACCOUNT_URL`: where people manage their account at the provider, linked from the platform (default: WeldID's `{OIDC_ISSUER}/account`, else none). Settings that can't work stop the start |
| `OIDC_SIGN_IN`, `ZITADEL_LOGIN_TOKEN`, `PLATFORM_URL` | `platform`: the platform shows its own sign-in screens (the ones Global shows) and the server is Zitadel's login client behind them at `/api/sign-in` (`modules/core-signin`, ADR SEC-016); `/config.json` then says `auth.signIn: "platform"`. Needs `ZITADEL_*`, and a service user with the `IAM_LOGIN_CLIENT` role: `ZITADEL_LOGIN_TOKEN`, else `ZITADEL_SERVICE_TOKEN`. `PLATFORM_URL` is where the links in its emails open the platform (unset: Zitadel's own pages). Invitations are accepted there too, on `/invite` at `PUBLIC_APP_URL` (`/api/sign-in/invitation/accept`). Attempts are counted in Valkey (`VALKEY_URL`; unset: per process). Unset or `provider`: the provider's own pages, and no `/api/sign-in` |
| `DATABASE_ENCRYPTION_KEY`, `DATABASE_ENCRYPTION_KEY_V2` | open encrypted `workspaces.database_url`; seal and open WeldConnect's store connection credentials; seal and open WeldBooks' stored credentials, tax ids and bank account numbers |
| `MOLLIE_API_KEY`, `MOLLIE_WEBHOOK_URL`, `MOLLIE_REDIRECT_URL`, `MOLLIE_API_URL` | Buying credits (the `credit-top-up` feature; unset key: unavailable, and `POST /api/credits/checkout` answers as without billing-worker): Mollie's API key, where Mollie posts payment changes (default `<PUBLIC_API_URL>/api/webhooks/mollie`, else `APP_API_PUBLIC_URL`, `PUBLIC_URL`), where a checkout returns when the client names no address (default `<PUBLIC_APP_URL>/settings/billing?credits=success`, else `PUBLIC_URL`), and the API's base URL (tests). A key without a webhook or return address stops the start. A top-up buys 1,000 to 1,000,000 credits at €0.01 each before VAT (ADR BILL-016; `credit_packages` is no longer read); pending checkouts are kept a week in Valkey (or this process) for the return page |
| `MOLLIE_CONNECT_CLIENT_ID`, `MOLLIE_CONNECT_CLIENT_SECRET`, `INTERNAL_API_SECRET` | WeldCommerce taking payments into each workspace's own Mollie account (ADR COM-013): the Mollie Connect app (both or neither; without it a workspace connects with its own API key and `oauthAvailable` is false), and the key that signs the OAuth `state` (`INTERNAL_API_SECRET`). The OAuth callback is `<CONNECTOR_WEBHOOK_BASE_URL, else WEBHOOK_BASE_URL, else PUBLIC_URL>/api/commerce-payments/connection/mollie/callback`, Mollie's webhook `<same>/webhooks/commerce/mollie/<connection id>`, and the merchant returns to `PUBLIC_APP_URL` (else the same). Stored tokens and keys are sealed with `DATABASE_ENCRYPTION_KEY` |
| `MOLLIE_BOOKS_CLIENT_ID`, `MOLLIE_BOOKS_CLIENT_SECRET` | WeldBooks taking invoice payments into each entity's own Mollie account (`books-online-payments`): a Mollie Connect app of its own, since Mollie sends a merchant back only to the address an app is registered with (both or neither; without it an entity connects with its own API key). Its redirect URI is `<CONNECTOR_WEBHOOK_BASE_URL, else WEBHOOK_BASE_URL, else PUBLIC_URL>/public/weldbooks/mollie/callback` |
| `TELNYX_API_KEY`, `TELNYX_CONNECTION_ID`, `TELNYX_SIP_CONNECTION_ID`, `TELNYX_PUBLIC_KEY` | WeldCall: Telnyx's API key (unset: the phone service is not activated), the Call Control connection numbers are synced from and the WebRTC credential connection, and the account's Ed25519 public key `/public/webhooks/telnyx` checks every webhook with (unset: every webhook is refused, 401). The voice agent's tool tokens are signed with the API key |
| `LIVEKIT_SIP_OUTBOUND_TRUNK_ID` (with `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`) | WeldCall phone calls on the media server (ADR CALL-005): the LiveKit outbound SIP trunk to the carrier (DIDWW), created by ops with `lk sip outbound create`. Set with the LiveKit key pair, a call from a workspace's `didww` number is a LiveKit room: `POST /api/calls` answers `{ data: { id, media: { engine: "livekit", url, room, token } } }` (the browser joins the room), `POST /api/calls/:id/dial` dials the number into it (45 s ringing, 4 h at most), `POST /api/calls/:id/hangup` closes it. Minutes come only from the server's own LiveKit webhook, `POST /public/webhooks/livekit-call` (signed with the key pair; livekit-server posts every room's events there as well as to WeldMeet's), and are charged per destination from the `telephony_service_rates` rate card (`call_out:+<prefix>` rows, longest prefix wins, fallback `call_out`, else 3 credits a started minute; an inactive matching row blocks the destination). Unset trunk: a call from a `didww` number answers 503. Attach a number by hand with `weldsuite admin phone-numbers add --workspace <ws> --number <E.164> [--did-id <DIDWW DID id>] [--name <text>] [--default] --reason <text>` (also `list`, `remove`) |
| `APP_API_PUBLIC_URL` | WeldDesk, WeldCall and WeldConnect: this server's public base URL, for the URLs a third party calls back on (OAuth redirects, the voice agent's `lookup_crm` tool, the CRM providers' webhooks and Google Calendar watch channels); by `ENVIRONMENT` otherwise |
| `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET` | WeldCalendar's two-way Google Calendar sync (ADR CAL-002): the Google OAuth client the connect flow, the `integrations.crm-sync` job, the watch renewal and the push of WeldCalendar's changes sign in with. Both or neither: without them `/config.json` lists `google-calendar-sync` as unavailable and the connect answers 400 `Provider google_calendar is not configured`. The client needs the Google Calendar API and the redirect URI `<PUBLIC_APP_URL>/settings/integrations/google-calendar/callback`; Google's change notifications arrive at `<APP_API_PUBLIC_URL>/webhook/gcal/<connection id>`. It may be the same client as `GOOGLE_CLIENT_ID` (WeldConnect's Google steps, redirect `<PUBLIC_APP_URL>/settings/integrations/callback`) with both redirect URIs registered. On the EU edition each workspace also switches Google on under Services outside the EU |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` | The install's Microsoft Entra app (work, school and personal accounts), used for WeldCalendar's two-way Outlook sync (ADR CAL-002) in the same places as Google's client. Redirect URI `<app>/settings/integrations/outlook-calendar/callback`, delegated permissions `User.Read`, `Calendars.ReadWrite` and `offline_access`. Graph calls `/webhook/msgraph/:id` on `APP_API_PUBLIC_URL`. Also used for mailboxes connected at Outlook in WeldMail (ADR MAIL-022): redirect URI `<app>/settings/integrations/outlook-mail/callback`, delegated permissions `Mail.ReadWrite` and `Mail.Send`, notifications on `/webhook/outlook-mail/:workspaceId/:accountId`; that part also needs `NATS_MAIL_INBOUND_SUBJECT` on the server (the chart sets it with `mailInbound.enabled`), or `/config.json` lists `outlook-mail` as unavailable. Both or neither: without them `/config.json` lists `microsoft-calendar-sync` as unavailable and the page is hidden |
| `HUBSPOT_CLIENT_ID`, `HUBSPOT_CLIENT_SECRET` | The install's HubSpot app, which imports companies, contacts and deals into WeldCRM, one way. Redirect URI `<app>/settings/integrations/hubspot/callback`, scopes `crm.objects.companies.read`, `crm.objects.contacts.read`, `crm.objects.deals.read` and `crm.schemas.deals.read`. The app's one webhook address is `/webhook/hubspot` on `APP_API_PUBLIC_URL`; the secret also checks its signatures. Both or neither: without them `/config.json` lists `hubspot-sync` as unavailable and the page is hidden |
| `PLATFORM_URL`, `BOOKS_API_URL`, `BANK_FEED_PROVIDERS`, `PONTO_CLIENT_ID`/`_CLIENT_SECRET`/`_ENV`/`_APPLICATION_ID`, `PONTO_MTLS_CERT`/`_KEY`, `PONTO_SIGNATURE_CERT_ID`, `PONTO_SIGNATURE_KEY`, `ENABLE_BANKING_APP_ID`/`_PRIVATE_KEY`, `FIELD_ENCRYPTION_AAD_WRITES` | WeldBooks: the platform origin for W-9 links, this API's public URL for Focus NFe's webhook, the bank feed providers on offer, each provider's credentials (Ponto's mTLS client certificate and key as PEM, `PONTO_ENV=sandbox` for a sandbox application, whose people authorize on the sandbox's own page, `PONTO_APPLICATION_ID` (the application's id in Isabel's developer portal) to turn on Ponto's webhooks, which then poll each connection once a day instead of every six hours, and optionally the signature certificate's id from Isabel's developer portal and its unencrypted private key as PEM, which then sign every Ponto request; Ponto requires signatures for payments only; Ponto's "sync now" sends the member's address, the `X-Forwarded-For` entry `TRUSTED_PROXIES` from the right, as Ponto API v2 requires, and waits up to 15 seconds for Ponto's synchronizations, while `bank-feed-due` only reads what Ponto's own four daily syncs fetched), and the field-encryption AAD switch the workers share. Starting a bank link asks for a second factor verified in the last 10 minutes only with Clerk sign-in; with `AUTH_PROVIDER=oidc` that step-up is off for now, as Zitadel's access tokens carry no `auth_time` or `amr` and the platform has no OIDC step-up yet. Avalara, Gusto and Focus NFe use the credentials a workspace stores (sealed with `DATABASE_ENCRYPTION_KEY`). The daily `books-sweep` keeps the tax reminders' markers in Valkey: without `VALKEY_URL` it sends none |
| `PEPPOL_PROVIDER`, `PEPPOL_API_KEY`, `PEPPOL_ENV`, `PEPPOL_API_URL` | WeldBooks' e-invoices over Peppol (the `books-peppol` feature; without a provider and a key: unavailable): the access point (`e-invoice.be`), the key of the install's reseller account there, `production` for real e-invoices (anything else is the sandbox, where nothing reaches the network) and the API's address when it is another one. The access point calls `<PUBLIC_URL>/public/peppol-webhooks/<token>` |
| `KVK_API_KEY`, `KVK_DAILY_LIMIT`, `KVK_API_URL` | WeldCRM's company lookup in the KvK register (`crates/company-lookup`). Unset key: no KvK search. With the key only the free search is used, and a pick is filled in from its hit (name, KvK number, street, city). `KVK_DAILY_LIMIT` turns on the paid company details and "Refresh from KvK": the paid calls (€0.02) each workspace may make a day; unset or 0: none. `KVK_API_URL` defaults to production |
| `DIGIPOORT_MODE`, `DIGIPOORT_AANLEVER_URL`, `DIGIPOORT_STATUS_URL`, `DIGIPOORT_CERT`, `DIGIPOORT_KEY`, `DIGIPOORT_CA` | WeldBooks' filing through Logius Digipoort (`crates/digipoort`): the BTW-aangifte, its suppletie and the Opgaaf ICP (Belastingdienst) and the jaarrekening (KvK), signed (WS-Security, RSA-SHA256) and sent over mutual TLS with the install's one PKIoverheid services server certificate, as the intermediary for every workspace. `DIGIPOORT_MODE` is `preprod` or `production`; unset or `simulated` keeps the worker's simulated submission and lists `vat-digipoort` and `kvk-digipoort` in `/config.json`. With a mode set, the two endpoints (the environment's aanleverservice and statusinformatieservice 1.2, from Logius' Aansluit Suite), the certificate chain and its unencrypted key (PEM) are required, and a start without them, or with a key that doesn't load, is refused. `DIGIPOORT_CA` adds the PKIoverheid roots Digipoort's server certificate chains to (Staat der Nederlanden Private Root CA – G1). `weldsuite cron digipoort-status` reads the open deliveries' statuses. The messages to the Belastingdienst also need `NL_SOFTWARE_RELATION_NUMBER`: without it `vat-digipoort` stays listed as unavailable, while `kvk-digipoort` works. Not yet tried against Logius: run the Aansluit Suite dialogues and a pre-production delivery per message type before production |
| `NL_SOFTWARE_RELATION_NUMBER` | The software relation number the Belastingdienst gives WeldSuite as a software developer, `SWO` and five digits (`SWO12345`). WeldHR: every loonaangifte carries it (`RelNr`); unset or malformed, no loonaangifte is generated (`missing_software_relation_number`). WeldBooks: every BTW-aangifte, suppletie and Opgaaf ICP carries it (`SoftwareVendorAccountNumber`); unset or malformed, `/config.json` lists `vat-digipoort` as unavailable and nothing is sent to the Belastingdienst. A plain value, not a secret: set it in `config.extraEnv`. Independent of `DIGIPOORT_*`: a loonaangifte filed by hand needs it too |
| `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY`, `CONNECT_API_URL` | WeldConnect: the GitHub App (WeldFlow's repositories and Projects, the workflow GitHub integration; unset: those routes answer 500 `GitHub App is not configured`) and the public origin of the workflow webhook URLs (default by `ENVIRONMENT`). The install state is signed with `INTERNAL_API_SECRET`; the install callback lands on `PUBLIC_APP_URL`. `SLACK_CLIENT_ID`/`SLACK_CLIENT_SECRET` and `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`: the workflow integrations' OAuth apps |
| `TELNYX_API_KEY` | WeldConnect: the `send_sms` step's Telnyx key (unset: the step fails `TELNYX_API_KEY not configured`). `send_email` steps go out through the customer-mail relay (`MAIL_SMTP_URL`) and the outbound guard, from one of the workspace's mailboxes; `INTERNAL_API_SECRET` is the bearer of `/api/internal/workflow-actions/*` (the engine runs those actions in the process) |
| `LEMLIST_API_KEY` | WeldData: the shared Lemlist key for the lead database (unset: searches and the filter catalog answer 500 `Lead database is not configured`). Search pages and the catalog are cached in Valkey when it is set |
| `WELDREACH_WARMUP_KEY`, `REACH_INBOUND_DOMAIN` | WeldReach: the key the warmup pool seals mailbox logins with (the workers' value; unset: the warmup jobs cannot open any login, so they park the mailboxes they touch with `credentials_unavailable`), and the domain mailboxes forward replies to (`reply+<token>@…`; unset: no replies are taken in: `serve`'s RCPT check and `consume` read it) |
| `REACH_LINK_DOMAIN` | WeldReach: the bare host of the unsubscribe links in cold emails (`links.example.org`, a domain apart from the platform's), read by `serve`, `consume` and the send sweep. The server answers `https://<host>/public/reach/unsubscribe/<token>`: a page with one button, and RFC 8058 one-click for mail clients. Links are signed with the field encryption key. Unset: emails carry no link, only a `mailto:` `List-Unsubscribe`, and people unsubscribe by replying. The chart sets it from `reach.linkDomain` |
| `REACH_SEND_QUEUE` | `nats`: `weldsuite cron reach-send-sweep` queues each workspace with outreach due on NATS for the `reach-send` subscriber of `weldsuite consume` (the chart sets it with `consume.enabled`); unset: the job sends itself |
| `REACH_WARMUP_QUEUE` | `nats`: `weldsuite cron reach-warmup-dispatch` queues the warmup mail due to be sent or engaged on NATS (`REACH_WARMUP`) for the `reach-warmup-send` and `reach-warmup-engage` subscribers of `weldsuite consume` (the chart sets it with `consume.enabled`); unset: the job sends and engages itself |
| `FINDYMAIL_API_KEY` | WeldData: the email finder's provider, read by the `data.welddata-enrich` job (unset: email-finder cells fail with `Findymail is not configured`) |
| `REALTIME_REGISTER_API_KEY`, `REALTIME_REGISTER_CUSTOMER`, `REALTIME_REGISTER_OTE`, `REALTIME_REGISTER_ADAC_API_KEY`, `REALTIME_REGISTER_ADAC_TLD_SET_TOKEN`, `REALTIME_REGISTER_CONTACT_ADMIN`/`_TECH`/`_BILLING`, `REALTIME_REGISTER_WEBHOOK_SECRET` | WeldHost: Realtime Register's API key and customer handle (unset: search, availability, transfers and the registrar toggles answer as the worker does without them), `true` for its OTE, the ADAC key and TLD set for search, the platform contact handles domains are registered on, and the `?token=` of its process webhook (unset: every delivery is refused) |
| `HETZNER_DNS_API_TOKEN`, `WELDHOST_NAMESERVERS` | WeldHost: Hetzner's Cloud DNS for customer DNS zones and records (ADR HOST-008), and the branded nameservers customers point their domains at (comma separated); unset token: the DNS record routes (WeldHost's and `/v1`'s) and the ownership check answer 500 `Hetzner integration is not configured.`, and WeldMail leaves the records of a WeldHost domain to be added by hand (ADR MAIL-019) |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` (or `CF_ACCOUNT_ID`) | WeldHost: the legacy Cloudflare Registrar, for domains with `registrar = 'cloudflare'` only |
| `PERMISSIONS_APP_ENFORCE` | `true` refuses per-app denials instead of logging them |
| `VIDEO_PROVIDER`, `LIVEKIT_URL`, `LIVEKIT_API_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_TOKEN_TTL_SECONDS` | WeldMeet's video provider (`crates/video-rooms`): `livekit` (the default once `LIVEKIT_URL` is set) or `realtimekit` (`CF_ACCOUNT_ID`, `CF_REALTIME_APP_ID`, `CF_REALTIME_APP_SECRET`). `LIVEKIT_URL` is what browsers connect to and what `/config.json` gives the platform (`videoProvider`, `videoUrl`); `LIVEKIT_API_URL` the API when it is reached elsewhere (in the cluster); the key pair signs join tokens and admin calls and verifies `/api/webhooks/livekit`; tokens can be used for `LIVEKIT_TOKEN_TTL_SECONDS` (600). Without the chosen provider's credentials (`weldsuite_video_rooms::configured`), `/config.json` leaves `meet` out of `modules`, so the platform hides WeldMeet. See "WeldMeet on LiveKit" below |
| `VALKEY_URL`, `VALKEY_CACHE_PREFIX`, `VALKEY_REALTIME_PREFIX` | cache, realtime publish and the WebSocket gateway (optional; without it, upload tokens live in the server process, enough for one replica only, and the gateway is off) |
| `REALTIME_PUBLIC_URL` | the gateway URL `/config.json` gives the frontends (default: the request's own origin with `/ws`) |
| `REALTIME_MAX_CONNECTIONS`, `REALTIME_MAX_CONNECTIONS_PER_USER`, `REALTIME_MAX_SUBSCRIPTIONS`, `REALTIME_MAX_MESSAGE_BYTES`, `REALTIME_SEND_QUEUE` | gateway limits per pod (20,000 sockets, 100 per person, 2,000 topics per socket, 1 MiB messages, 1,024 queued messages before a slow client is dropped) |
| `REALTIME_INTERNAL_SECRET` | `x-internal-secret` of `/publish/*` and `/internal/presence` (optional; unset refuses them) |
| `VALKEY_DESK_ASSIGNMENT_PREFIX` | WeldDesk: where the `AssignmentRouter` keeps each workspace's rotation and recent picks on Valkey (default `weldsuite:desk-assignment:`), so auto-assignment's round robin holds across pods. Without `VALKEY_URL` they live in the server process (one replica's worth) |
| `MONEYBIRD_CLIENT_ID`, `MONEYBIRD_CLIENT_SECRET`, `CONNECTOR_WEBHOOK_BASE_URL` | The connectors: the Moneybird OAuth app, and the public origin stores deliver their webhooks to (default by `ENVIRONMENT`) |
| `EXACT_ONLINE_CLIENT_ID`, `EXACT_ONLINE_CLIENT_SECRET` | The Exact Online connector: the app registered in the Dutch Exact Online App Center, with `<PUBLIC_APP_URL>/settings/integrations/callback` as its redirect URI. The server and the connector catch-up job both need them (they renew the tokens); unset, Exact Online is not offered |
| `CONNECT_ALLOW_PRIVATE_NETWORKS` | WeldConnect: `true` lets workflow steps (HTTP Request, webhooks, the providers) and the connectors whose store or server URL a member types (WooCommerce, Shopify, MCP servers, and their catch-up probes) reach a private or reserved address, for a self-hosted install that automates its own network (refused by default, on every redirect too: a workflow's author chooses the URL, and the pod sits next to the cluster's own services) |
| `ODOO_ALLOW_PRIVATE_NETWORKS` | The Odoo connector: `true` lets its syncs, credential tests and WeldStash's RFQ push reach an Odoo on a private or reserved address, for a self-hosted install whose Odoo is on its own network (refused by default: a member chooses the host, and the pod sits next to the cluster's own services) |
| `PONTO_APPLICATION_ID` | The bank feed receiver: Ponto's deliveries are checked with it and the `PONTO_MTLS_CERT`/`_KEY` certificate (without the id: refused, 401; neither it nor the OAuth client: 404) |
| `GITHUB_APP_SLUG`, `GITHUB_APP_CLIENT_ID`/`_SECRET`, `GITLAB_OAUTH_CLIENT_ID`/`_SECRET`, `BITBUCKET_OAUTH_CLIENT_ID`/`_SECRET`, `AZURE_DEVOPS_CLIENT_ID`/`_SECRET`, `APP_URL`, `WEBHOOK_BASE_URL` | WeldMerge: the GitHub App's install page (unset: `install-url` answers 503) and its user authorization for members, the OAuth apps of GitLab.com, Bitbucket Cloud and Azure DevOps (unset: their authorize URLs answer 503), the platform origin OAuth and the App's setup redirect land on (`/weldmerge/oauth/callback`; required for OAuth), and the public origin provider webhooks deliver to (`${WEBHOOK_BASE_URL}/webhooks/merge/<provider>/<key>`). Tokens are sealed with `DATABASE_ENCRYPTION_KEY`; the install state is signed with `INTERNAL_API_SECRET`; the OAuth state lives in Valkey, or in this process without it |
| `CF_ACCOUNT_ID` (or `CLOUDFLARE_ACCOUNT_ID`), `AI_GATEWAY_API_TOKEN` (else `CLOUDFLARE_API_TOKEN`, `CF_API_TOKEN`), `CF_AI_GATEWAY`, `CF_AIG_TOKEN`, `AI_FALLBACK_MODEL` | WeldMerge: a release's notes written by the model on the Cloudflare AI Gateway's OpenAI-compatible endpoint (`@weldsuite/ai`'s settings: the account, its token, the gateway id (default `default`), a separate gateway token, and the model a refused third-party call falls back to, `none` to disable). Unset account: `generate-notes` answers 503. With the master database the call is charged to the workspace's prepaid credits |
| `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET` | The GitHub App: its id and private key (PKCS#1 or PKCS#8 PEM) for installation tokens (unset: the GitHub jobs fail at `acquire-token`, as on Global), and the App-level secret `POST /webhooks/github` checks each delivery with (else the connection's own; neither: 401) |
| `DISCORD_BOT_TOKEN` | WeldDesk: the bot a helpdesk workflow posts its messages to a Discord conversation with (optional; unset: nothing is posted, as on Global without it). Slack conversations use the bot token of the workspace's Slack integration |
| `WIDGET_TOKEN_SECRET` | WeldDesk: the helpdesk widget API (`/public/helpdesk-widget`) signs its visitors' conversation-room tokens with it and the gateway verifies them, the workers' value (optional; unset: `POST /api/realtime/token` answers 500 and visitors get no live updates) |
| `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_PRIVATE_KEY` | WeldChat's call ring on iPhones: an APNs auth key (its id, the Apple team's id and the `.p8` PEM; `\n` escapes are accepted) of the team that owns the WeldChat app, which sends Apple's `VoIP` push to the topic `com.weldsuite.weldchat.voip` (production first, the sandbox when production refuses the token), so CallKit rings the phone on the lock screen. Only used with all three set (optional; unset: an iPhone gets the ordinary "Incoming call" notification and no CallKit ring; Android's ring is an FCM data message and needs none of them). The same key sends the native iOS apps' notifications (`apns` tokens) as APNs alerts to each app's bundle id, `com.weldsuite.<app code>`; unset, those tokens are skipped and stay registered |
| `FCM_SERVICE_ACCOUNT` | The native Android apps' notifications (`fcm` tokens) and WeldChat's Android call ring (`fcm_call` tokens, a data-only high-priority message) over FCM HTTP v1: the JSON key file of a service account of the Firebase project every app is in (`project_id`, `client_email`, `private_key`, `token_uri`), with the Firebase Cloud Messaging API Admin role. The server signs an assertion with it and keeps the access token until five minutes before it expires (optional; unset or not a key file: those tokens are skipped, with one warning, and stay registered) |
| `CALL_RING_SECRET` | WeldChat: the HMAC-SHA256 key of the ring token each incoming-call push carries (`declineToken`, valid two minutes), which lets the phone's lock-screen or CallKit Decline end the ring at `/public/chat-calls/decline` without a session, while the app is not running. A random value (`openssl rand -hex 32`) (optional; unset: no `declineToken` is minted and `/public/chat-calls/decline` answers 401, so the phone can only decline through the app with its session, and a Decline the app does not get to send leaves the caller ringing until the ring times out) |
| `NATS_URL`, `NATS_USER`/`NATS_PASSWORD` or `NATS_TOKEN`, `NATS_ENTITY_EVENTS_STREAM`, `NATS_ENTITY_EVENTS_SUBJECT`, `NATS_ENSURE_STREAMS` | entity events (optional) |
| `NATS_PANEL_EVENTS_STREAM`, `NATS_PANEL_EVENTS_SUBJECT`, `NATS_PANEL_EVENTS_MAX_AGE_DAYS` | WeldPanel: the events stream the collector writes `events_v1` rows to (default `PANEL_EVENTS` on `panel.events.v1.<workspace>`), created with `NATS_ENSURE_STREAMS`, and how many days it keeps rows (0, the default: no age limit). Without NATS the collector accepts batches and writes nothing |
| `PANEL_QUERY_CONCURRENCY`, `PANEL_QUERY_MEMORY_MB`, `PANEL_QUERY_TIMEOUT_SECONDS`, `PANEL_QUERY_TARGET_PARTITIONS` | WeldPanel reports in `serve`: statements a pod runs at once (default 4; one report sends one fewer at a time), the memory one may hold before it fails (default 256), how long one may run (default 30 seconds) and DataFusion's threads per statement (default 4). Empty keeps the default. Size concurrency × memory to the server's memory limit (chart: `config.panel.query`, 3 × 128 MB in the default 768 Mi) |
| `PANEL_GEOIP_FILE` | WeldPanel's geo database: a MaxMind DB file in the City layout the collector looks a visitor's address up in when no proxy sent geo headers (default `/srv/geoip/dbip-city-lite.mmdb`, DB-IP's IP to City Lite under CC BY 4.0, the release of the month the image was built, its attribution in `/srv/geoip/NOTICE`; a newer City Lite or a MaxMind GeoLite2 or GeoIP2 City file reads the same; `off`: no lookups). Read at start, into memory (about 125 MB), and only with the panel bucket (`S3_BUCKET_PANEL`) set; a file that is missing or unreadable is logged and leaves lookups off. A new file takes a restart. Self-hosted installs get each month's data with a release built that month, or point it at their own file (the chart's `config.panel.geoip`) |
| `PANEL_ASN_FILE` | WeldPanel's network database, for the bot filter: a MaxMind DB file in the GeoLite2 ASN layout (default `/srv/geoip/dbip-asn-lite.mmdb`, DB-IP's IP to ASN Lite, of the same release as the City Lite; about 10 MB in memory; `off`: the bot filter knows no data centres). Read as `PANEL_GEOIP_FILE` is |
| `PANEL_COLLECTOR_URL`, `PANEL_SDK_FILE`, `PANEL_RECORDER_FILE`, `PANEL_VITALS_FILE` | WeldPanel: the collector origin the install snippets and the server SDK point at (default: the request's own origin, which serves the collector too, `/v1/track` and `/v1/import` included), and the bundles served as `/s.js`, `/rec.js` and `/v.js` (default `/srv/panel/panel.global.js`, `panel-recorder.global.js` and `panel-vitals.global.js`, which the image carries; a missing one answers 404). The day's salt, the daily event and recording counts and the per-IP rate limits need `VALKEY_URL` across pods. Recording chunks and heatmap snapshots go to the panel bucket (`S3_BUCKET_PANEL`; unset: `POST /r` and `/snap` answer 204 and store nothing), their index rows to `PANEL_STATE` (`panel.replays.v1.<workspace>`) |
| `PANEL_CUSTOM_DOMAINS`, `PANEL_COLLECTOR_HOST`, `PANEL_DOMAINS_NAMESPACE`, `PANEL_DOMAINS_SERVICE`, `PANEL_DOMAINS_SERVICE_PORT`, `PANEL_DOMAINS_INGRESS_CLASS`, `PANEL_DOMAINS_ISSUER`, `PANEL_DOMAINS_ISSUER_KIND`, `PANEL_DNS_RESOLVER` | WeldPanel: collection on a customer's own host name (ADR PANEL-014, `modules/panel/src/monitor/cert_manager.rs`; chart `config.panel.customDomains`). With `PANEL_CUSTOM_DOMAINS=cert-manager` and the CNAME target `PANEL_COLLECTOR_HOST`, a host name whose CNAME chain reaches the target (looked up over DNS-over-HTTPS at `PANEL_DNS_RESOLVER`, default Cloudflare's) gets a cert-manager `Certificate` from the issuer (default the `letsencrypt` `ClusterIssuer`) and an `Ingress` (that class) sending the collector's paths to the Service, in the namespace, through the Kubernetes API with the pod's service-account token; both carry WeldPanel's labels and go with the domain. Host names under the target's parent domain are refused. Unset: the domain routes answer 503 `FEATURE_UNAVAILABLE` |
| `SMTP_URL` | system mail: `smtp://user:password@relay:587?tls=required`, `smtps://…:465` or `smtp://mailpit:1025` (optional; unset skips mail, as the workers without `SEND_EMAIL`). Calendar and meeting invitations, booking mail and WeldDesk's scheduled reports come from the same address and use it too (unset: `MAIL_SMTP_URL`) |
| `SYSTEM_EMAIL_FROM` | send from this address instead of `notifications@mail.weldsuite.eu` (optional) |
| `SIGN_SESSION_SECRET`, `SIGN_PORTAL_URL` | WeldSign: the key of signer sessions and access-code hashes (the workers' value), and the signer portal's origin for signing links (default `https://sign.weldsuite.eu`) |
| `PROJECT_PORTAL_URL` | WeldFlow: the client portal's origin (`https://projects.weldsuite.org`), for the links in the portal invitation and in status reports emailed to client contacts. Unset: those emails are not sent. `weldsuite cron flow-status-reports` (daily) drafts the status reports whose cadence has come due, over the `status_report_due` due index |
| `WELDPASS_ROOT_KEY`, `WELDPASS_ROOT_KEY_V2` | WeldPass: the root key that wraps every vault's key (64 hex characters, the workers' value, so either backend opens the other's vaults), and the new one while a rotation is in flight (`weldsuite admin weldpass rewrap` moves every vault key to it; `status` shows what is left). Unset: the vault routes answer 500 `CRYPTO_ERROR` and `weldsuite doctor` fails. Losing it makes every stored secret unrecoverable |
| `WELDPASS_BREACH_CHECK` | self-hosted only: `true` lets WeldPass check saved passwords against Have I Been Pwned's list of leaked passwords (`api.pwnedpasswords.com`, Australia). Only the first five characters of a password's SHA-1 hash are sent. Unset: off. On the EU edition each workspace switches it on itself, under Services outside the EU |
| `COLLAB_ROOMS_URLS`, `COLLAB_ROOMS_SECRET` | WeldDocs', WeldSheets' and WeldBoard's live editing (`docs/collab-rooms.md`): every collab-rooms pod's URL, comma separated (the chart lists them), and the `x-internal-secret` both ways. A room's calls and its socket go to the pod that wins rendezvous hashing on the room id. Unset: every route that needs a room or an engine (create, import, convert, session, live snapshot, export, versions, connected tables' refreshes) answers 503, and `/config.json` lists `collab-rooms` as unavailable, so the platform hides WeldDocs, WeldSheets and WeldBoard |
| `SIGN_PORTAL_SECRET` | WeldSign: the key the signer portal sends with every call to `/public/sign-portal` (ADR FE-017); unset refuses those calls (503) |
| `SIGN_TRUST_MODE` | WeldSign eIDAS (`crates/trust-services`, plan weldsign-eidas): `off` (default: simple signatures, nothing sealed), `local` (a throwaway test CA, seal and TSA in process; refused when `ENVIRONMENT=production`), `key` (the operator's own seal key, no advanced or qualified signers) or `csc` (a qualified trust service provider over the CSC API v2). A mode that is set but incomplete refuses to start |
| `SIGN_CSC_PROVIDER`, `SIGN_CSC_BASE_URL`, `SIGN_CSC_OAUTH_URL`, `SIGN_CSC_CLIENT_ID`, `SIGN_CSC_CLIENT_SECRET`, `SIGN_CSC_AES_PROFILE`, `SIGN_CSC_QES_PROFILE` | `csc`: the provider's name as signers see it, its CSC API base, its OAuth server (default `<base>/oauth2`), WeldSign's client there, and the provider's profile per level (sent as `clientData`); a level without a profile is not offered. The provider must accept `<SIGN_PORTAL_URL>/signature-callback` as redirect URI |
| `SIGN_SEAL_CREDENTIAL_ID`, `SIGN_SEAL_PIN`, `SIGN_SEAL_CERT`, `SIGN_SEAL_KEY`, `SIGN_SEAL_NAME` | The seal on every completed request: a credential at the QTSP (`csc`), or a PEM certificate chain with its unencrypted PKCS #8 key (P-256 or RSA, `key`; never qualified). Without one nothing is sealed |
| `SIGN_TSA_URL`, `SIGN_TSA_USERNAME`, `SIGN_TSA_PASSWORD` | An RFC 3161 timestamp authority (`csc`, `key`): signature timestamps (B-T) and the document timestamp (B-LTA) |
| `SIGN_AES_CREDITS`, `SIGN_QES_CREDITS` | Credits an advanced or qualified signer costs when staff set no price list (master `system_settings` `weldsign.signature_pricing`); 0, the default, is free |
| `FORMS_PORTAL_SECRET`, `FORMS_PORTAL_URL`, `FORMS_SESSION_SECRET` | WeldForms: the key the forms portal sends with every call to `/public/forms` (`X-Forms-Portal-Key`, ADR FORMS-002; unset refuses them, 503), the portal's origin for public links (`<url>/f/<publicId>`, default `https://forms.weldsuite.eu`; the chart's `config.forms.portalUrl`), and the key of respondent sessions, verification tokens and the keyed hashes of IPs, browser keys and codes (the workers' value, so a session either backend issued opens on the other; unset: the session routes answer 503) |
| `BOT_CHECK_PROVIDER`, `ALTCHA_HMAC_KEY`, `TURNSTILE_SECRET_KEY`, `TURNSTILE_SITE_KEY` | WeldForms' bot check (ADR FORMS-005): `altcha` (the chart's default: self-hosted proof of work, its challenges signed with `ALTCHA_HMAC_KEY`, `GET /public/forms/altcha/challenge`), `turnstile` (Cloudflare's siteverify over HTTP) or `none` (the default without the chart, local development). The cache (Valkey) holds the public cache, seeds, codes and the forms' counters; without it this process does (one replica) |
| `FORMS_MIN_FILL_MS` | WeldForms: the minimum time between a session's start and its submit (default 1500), lowered by the worker's tests |
| `MAIL_INBOUND_SECRET` | WeldMail: the key Haraka sends (`Authorization: Bearer`) with the `RCPT TO` check, `POST /internal/mail-inbound/recipients` (MAIL-010); unset refuses it (503, Haraka answers 451) |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET_PRIVATE`, `S3_BUCKET_PUBLIC`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE` | files: the private bucket and the public one (optional; mail attachments, chat files and other private keys go to the private one, `weldsuite_ports::key_access`; any S3 store: RustFS, Garage, Ceph RGW, Hetzner, AWS) |
| `RESTATE_INGRESS_URL`, `RESTATE_ADMIN_URL`, `RESTATE_DEPLOYMENT_URI`, `JOBS_PORT` | durable jobs on Restate: start through the ingress; each pod serves the jobs service on `JOBS_PORT` (9080) and registers `RESTATE_DEPLOYMENT_URI` with the admin API at start. Unset: jobs run in the server process and a restart loses them |
| `S3_PUBLIC_URL` | the public bucket's own URL (the workers' `R2_PUBLIC_URL`, chart `config.files.publicUrl`), for public objects (avatars, logos, published documents) and Drive rows that store only a key. Unset, those links name Global's test bucket host, as the TypeScript routes do |
| `S3_ENSURE_BUCKETS` | `true`: create the private and public buckets at start when the store doesn't have them (the chart's bundled object store, `bundle.objectStorage`) |
| `S3_PUBLIC_VIA_SERVER` | `true`: serve the public bucket's objects at `/api/storage/public/<key>` to anyone (a private file left there from before asks for a sign-in), for an object store with no public endpoint of its own (the bundled one, unless `config.files.publicUrl` names one; the chart then points `S3_PUBLIC_URL` there). Unset, that route answers only local development, as in TypeScript |
| `STORAGE_SIGNING_KEY` | signs the files cookie and the signed URLs that open private objects (`/api/storage`); the same value as app-api's, so either backend accepts the other's. Unset: `POST /api/storage/access` and `/sign` answer 503, and a private object opens only with a session token |
| `ZITADEL_API_URL`, `ZITADEL_SERVICE_TOKEN`, `ZITADEL_PROJECT_ID`, `ZITADEL_HOST`, `ZITADEL_INVITE_URL_TEMPLATE` | the identity provider's management API (`crates/adapters-oss/src/zitadel.rs`): a service user's token (`IAM_OWNER`), the WeldSuite project, the `Host` for an in-cluster URL, the invite link (optional; unset: the platform's `/invite` with `OIDC_SIGN_IN=platform`, else Zitadel's page) |
| `IDENTITY_PROVIDER`, `WELDID_ADMIN_URL`, `WELDID_CLIENT_ID`, `WELDID_CLIENT_KEY` | `zitadel` or `weldid` (unset: Zitadel when `ZITADEL_*` is set). `weldid` (`crates/adapters-oss/src/weldid.rs`): users and sessions through WeldID's admin API at `WELDID_ADMIN_URL` (in-cluster; sent with `OIDC_ISSUER`'s host), as the `private_key_jwt` client `WELDID_CLIENT_ID` signing with the ES256 key `WELDID_CLIENT_KEY` (PEM, a Secret); workspaces, memberships and the seat limit from WeldSuite's own tables; `identity-sync` reads WeldID's event feed (watermark `identity_sync.weldid_watermark`). Needs `AUTH_PROVIDER=oidc`, `OIDC_SIGN_IN=provider` (WeldID shows its own screens) and header mode; `/config.json` names `accountUrl` (`{OIDC_ISSUER}/account`) and `identityProvider: "weldid"`. Invitations answer unavailable until the master table for pending invitations exists |
| `IDENTITY_PROVIDER=oidc`, `OIDC_EMAIL_VERIFIED_CLAIM` | a customer's own OIDC provider that only authenticates (Keycloak, Microsoft Entra ID, Authentik; self-hosted plan E1, `crates/adapters-oss/src/oidc_identity.rs`): there is no API to call. Workspaces, memberships, roles and invitations live in WeldSuite's own master tables (the code WeldID's adapter shares, `memberships.rs`); invitations go out in WeldSuite's own email (`SYSTEM_EMAIL_FROM`) and bind on the first sign-in whose token carries the invited address with the verification claim true. `OIDC_EMAIL_VERIFIED_CLAIM` names that claim (default `email_verified`; Entra ID: `xms_edov`). A signed-in person's master `users` row is written from their token (email, names), once per server and change. No seat limit at the provider, and `identity-sync` has nothing to read. Needs `OIDC_SIGN_IN=provider` and header mode; `WELDID_ADMIN_URL` is refused, `ZITADEL_*` ignored. Operator guides: `apps/web/docs/src/content/self-hosting/` |
| `TENANT_SHARDS`, `TENANT_REGION`, `FIELD_ENCRYPTION_AAD_WRITES` | new workspace databases on CloudNativePG shards (a JSON list, `crates/adapters-oss/src/cnpg.rs`), their region, and sealing their URLs as v3. With shards and Zitadel set the server serves `/api/onboarding` and runs `workspace.provision` (optional) |
| `PARTNER_PORTAL_URL` | the reseller portal named in a territory request's email (default `https://partner.weldsuite.org`) |
| `SPA_DIR` | serve the built SPA in this directory for every path the routes don't answer; the image sets `/srv/spa`, empty serves the API alone. With `S3_BUCKET_PRIVATE` set, the server copies the build's `/assets/` files there (`platform-builds/`) and serves the ones of releases it replaced until a week after they last ran, so a tab open on one, in a call for example, can still open every screen |
| `HELPDESK_WIDGET_DIR` | WeldDesk's helpdesk widget (`apps/web/helpdesk-widget`), built to call `/public/helpdesk-widget` on its own origin; the image sets `/srv/helpdesk-widget` |
| `HELPDESK_WIDGET_HOSTS` | host names, comma-separated (`widget.<domain>`), served the widget's build in place of the SPA; empty (the default) serves it nowhere. Needs `HELPDESK_WIDGET_DIR` |
| `EDITION`, `PUBLIC_ENV` | edition flags in `/config.json` (`bins/weldsuite/src/edition.rs`): `self-hosted` (default) or `eu`, and a JSON object of public platform settings by their `VITE_*` name (only the names in `PUBLIC_ENV_KEYS`; any other stops the start). The modules offered (`RUST_PORTED_MODULES`) and the features this backend lacks (`UNAVAILABLE_FEATURES`) follow the code |
| `MOBILE_MIN_VERSIONS` | the native apps' forced-update gate: a JSON object from app code to the oldest app version that still works with this server (`{"weldpass":"2.0.0"}`), served as `/config.json`'s `mobile.minVersions` (the chart sets it from `config.mobile.minVersions`). An app code outside the permission catalog or a version that isn't `MAJOR.MINOR.PATCH` stops the start; unset or `{}`: no `mobile` key, no gate |
| `PUBLIC_API_URL` | the public API's origin (this host, e.g. `https://app.example.eu`) that the `weld` CLI is told after its device login; unset names the hosted install's `api(.test).weldsuite.eu`. The frontends get it from `PUBLIC_ENV`'s `VITE_EXTERNAL_API_URL` |
| `EXTERNAL_API_URL`, `USER_APP_BUNDLE_SIGNING_KEY` (else `INTERNAL_API_SECRET`), `USER_APP_BUNDLE_ORIGIN`, `USER_APP_FRAME_ANCESTORS`, `WELDSUITE_APP_PUBLISHER_WORKSPACE_IDS` | WeldApps: where the app gateway forwards to (the public API at `/v1`; the chart points it at the release's own Service, `config.publicApi.gatewayUrl` overrides), the bundle-link signing secret (the same value as app-api's, so links open on either backend), the dedicated bundle origin, extra `frame-ancestors`, and the workspaces whose apps are first-party (all optional; without a signing secret, private bundles fail closed) |
| `MCP_SERVER_URL`, `OIDC_ISSUER` | The MCP server (`/mcp`): the public origin AI clients reach it on, which its OAuth discovery documents name (the chart sets it from `config.mcp.serverUrl`, else the first ingress host), and the authorization server they point at (unset `MCP_SERVER_URL`: `/mcp` answers 503 and no discovery is served) |
| `OPENAI_APPS_CHALLENGE` | OpenAI's domain verification token for the ChatGPT plugin directory, served as plain text at `/.well-known/openai-apps-challenge` on the MCP host (the chart sets it from `config.mcp.openaiAppsChallenge`; unset: that path is a 404) |
| `FEATURE_FLAGS` (`defaults`/`master-db`), `FEATURE_FLAGS_REFRESH_SECONDS` | where flag values come from |
| `TEST_FIXTURES_TOKEN` | unlocks `X-Test-Flags` in `development`/`test` |
| `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_SERVICE_NAME` | export traces over OTLP/HTTP (optional) |
| `PORT`, `HOST` | listen address (default `0.0.0.0:8080`) |
| `METRICS_ADDR` | Prometheus metrics, `GET /metrics`, on a listener of their own, never the API's port (default `0.0.0.0:9464`; `off` or empty turns it off). `serve`, `consume` and `mta` serve it, `cron` runs don't; names, labels and buckets in `bins/weldsuite/src/monitoring.rs` (chart `metrics`) |
| `TRUSTED_PROXIES` | how many proxies in front of the server append to `X-Forwarded-For` (default 1, the ingress controller; 2 with a CDN the ingress trusts): the client's address, which the helpdesk widget's rate limit keys on, is that many entries from the right. `CF-Connecting-IP` is not trusted on Kubernetes |
| `ENVIRONMENT`, `LOG_FORMAT` (`json`/`text`), `RUST_LOG` | reporting and logs |
| `DATABASE_MASTER_MAX_CONNECTIONS`, `TENANT_POOL_MAX_CONNECTIONS`, `TENANT_POOLS_MAX`, `WORKSPACE_CACHE_TTL_SECONDS` | pools and the workspace cache |
| `SHUTDOWN_DELAY_SECONDS` | how long `/readyz` fails after SIGTERM before connections stop |

`weldsuite consume` runs the entity-event subscribers on NATS JetStream: one durable
consumer per subscriber on the hub stream, retries with backoff, a dead-letter
stream. It reads the same database, NATS and Valkey variables, needs no sign-in
settings, and has its own (`CONSUME_SUBSCRIBERS`, `NATS_STREAM_REPLICAS`, `NATS_STREAM_MAX_BYTES`,
`NATS_DEAD_LETTER_MAX_BYTES`,
`NATS_DEAD_LETTER_STREAM`, `EMBEDDINGS_URL`/`EMBEDDINGS_MODEL`/`EMBEDDINGS_API_KEY`,
`WEBHOOK_ALLOW_PRIVATE_NETWORKS`, `WEBHOOK_RETRY_SWEEP`, `CONSUME_DRAIN_SECONDS`,
`RESTATE_INGRESS_URL` for the `weldconnect` subscriber's workflow runs):
the list and the stream layout are in `bins/weldsuite/src/consume/`.
With `S3_BUCKET_MAIL` set it also runs `mail-inbound` (in the default list then;
named in `CONSUME_SUBSCRIBERS` it needs the bucket), on its own stream:
`S3_BUCKET_MAIL` on `S3_ENDPOINT` (the keys and `S3_FORCE_PATH_STYLE` as for
files), `S3_BUCKET_PRIVATE` for attachments, `S3_BUCKET_PUBLIC` and
`R2_PUBLIC_URL` (else `S3_PUBLIC_URL`) for avatars and links, `NATS_MAIL_INBOUND_STREAM`/`_SUBJECT`/`_DLQ_STREAM`
(`MAIL_INBOUND` on `mail.inbound`, dead letters in `MAIL_INBOUND_DLQ`).
With `S3_BUCKET_PANEL` set (chart: `config.panel.bucket`) it also runs
`panel-writer`: WeldPanel's rows from `PANEL_EVENTS` and `PANEL_STATE` into
the Iceberg tables in that bucket (`lake/`), committed at
`PANEL_WRITER_FLUSH_BYTES` (64 MiB) or `PANEL_WRITER_FLUSH_SECONDS` (300),
each table by one replica at a time under a lease in Valkey (`VALKEY_URL` is
required then); bad rows go to `PANEL_DLQ`. A commit (the writer's, or
maintenance's) whose `COMMIT` to the catalog fails is settled by reading the
catalog row again: if it landed it stands; only if it didn't are its files
deleted; if that can't be told, nothing is deleted (the orphan sweep takes
what no commit names) and the writer starts over from the sequence the table
holds. Beside it `panel-state` applies the collector's people, identity and
group calls to the workspaces' tenant databases in stream order: a call whose
data the database refuses (a broken constraint) goes to `PANEL_DLQ`, but when
a workspace's database, the workspace registry or NATS fails, that
workspace's calls wait unacknowledged and in order (tried again after a pause
doubling up to 30 seconds) while the other workspaces go on, until 10,000
calls wait. And `analytics` writes every app's entity events from the hub
into the app analytics history, `analytics.entity_events_v1` in the same
bucket (ADR EVT-023): one row per event with the allow-listed fields of its
data and changes (`weldsuite_events::history`), committed as `panel-writer`
commits, under a lease of its own, dead letters on the hub's; the records a
workspace had before it started get their state from
`weldsuite admin analytics snapshot` ("Staff work"). The gauge
`weldsuite_lake_writer_lag_seconds` says how far each table is behind its
feed. `NATS_PANEL_EVENTS_MAX_AGE_DAYS`
(chart: 7) is how long both streams keep rows; with `NATS_ENSURE_STREAMS`
consume applies it to an existing stream, which `serve` never changes. The
nightly `weldsuite cron panel-maintenance` keeps the tables (erasure from
`panel_erasure_ledger` of the requests whose rows the writer has committed:
older than `PANEL_WRITER_FLUSH_SECONDS` plus ten minutes, and, with
`NATS_URL`, than the oldest row it hasn't committed less ten minutes;
retention by plan, compaction, snapshot expiry, the
orphan sweep; the history only loses a deleted workspace's rows, and the run
reports its size per workspace), deletes what Global's R2 lifecycle rules delete from the
replays bucket (recording chunks under `replays/30d/` and `replays/90d/`
after 30 and 90 days, a favourite's `replays/keep/` copies after 396,
heatmap snapshots after 90, each counted from when it was written). The
collector's project records follow the replay tier of their workspace's plan
(`90d` on Scale and Enterprise, `30d` otherwise and without billing): written
with every registry write, and moved by the usage settlement of
`weldsuite cron panel-usage`, as on Global. Between nightly runs
`weldsuite cron panel-compact` (every 15 minutes, skipping 02:30 to 05:00 UTC)
compacts today's and yesterday's small files, merges small manifests and
expires snapshots older than an hour, sparing any that was current in the last
ten minutes, as the nightly expiry does. Reports run in `serve`: each pod runs
at most `PANEL_QUERY_CONCURRENCY` statements at once, each with
`PANEL_QUERY_MEMORY_MB` and `PANEL_QUERY_TIMEOUT_SECONDS` (chart:
`config.panel.query.*`), loads a table again only when its catalog row
changed, and keeps statements over days that no longer change in Valkey until
the next nightly run. Without the bucket WeldPanel analytics is off.

## Releases and upgrades

### Versions

`weldsuite version` names the release, the commit and the build:
`weldsuite 1.4.0 (commit 0123456789ab, build sha-0123456789ab)`. The commit
is stamped into the image (the Dockerfile's `WELDSUITE_COMMIT` build
argument in its last stage, read with `option_env!`, so the cached Rust layer
is reused); the release is `WELDSUITE_RELEASE`, which the chart sets to its
own version (a release's `X.Y.Z`, a main build's `X.Y.Z-main.N`), and the
build `WELDSUITE_BUILD`, the image tag. `/version` answers all three with the
package version and the start time; `/health` and `/config.json` carry
`version`, the release (the package version when none is set).

### Releases

A release is the "Rust release" workflow, run by hand from `main` with a
main build's tag (`sha-<12>`), a version newer than every release, and
whether it becomes the `stable` or the `lts` channel's release. It checks
that every image of that build has both platforms and a valid signature from
"Rust images", tags the same digests `X.Y.Z` and signs them again under its
own name, publishes the chart to `oci://ghcr.io/weldsuite/releases/weldsuite`
(signed), and creates the GitHub release `weldsuite-vX.Y.Z`: notes listing
the pull requests since the previous release that touched `rust/`
(`.github/scripts/release-notes.mjs`), the SBOMs, and `channels.json`.

The channels (`.github/scripts/release-channels.mjs`): `latest` is the
newest release; `stable` a release chosen each month, with fixes for a month;
`lts` one chosen a year, with fixes for twelve months. A fix release on a
channel's line (the same `X.Y`) keeps the line's end-of-fix date. The
current channels are always at
`https://github.com/weldsuite/weldsuite/releases/download/weldsuite-channels/channels.json`:

```json
{ "schema": 1, "updatedAt": "2026-12-05",
  "latest": { "version": "1.4.0", "releasedAt": "2026-12-05" },
  "stable": { "version": "1.4.0", "since": "2026-12-05", "fixesUntil": "2027-01-05" },
  "lts":    { "version": "1.0.2", "since": "2026-06-01", "fixesUntil": "2027-06-01" } }
```

An install upgrades by at most two minor versions at a time: `weldsuite
migrate` (the chart's migration Job) compares `WELDSUITE_RELEASE` with the
release the install last ran and refuses a bigger jump, exit status 3, before
it migrates anything. Upgrade through the releases in between, or add
`--allow-skip` to `migrations.args` when the release notes say the jump is
safe. Into a new major version, `X.0` and `X.1` count one and two steps past
the last release of the major before. A rollback, a main build, a
development build and a fresh install are never refused. After a successful
run over the master database, `migrate` records the install in the master
database's `system_settings`: `install.id` (an `ins_…` id, made once),
`install.release`, and `install.release_history` (the last hundred releases,
each with its build, commit and time). `weldsuite doctor` names them.

`deploy/kind/upgrade-test.sh` (the "Rust upgrade" workflow, nightly and on
pull requests that touch the chart, the kind harness, the migrations or
`migrate`) installs the newest release into kind, seeds a workspace, writes
to it, upgrades to the checkout's chart and image, and checks the
migrations, `weldsuite doctor`, the API, the install state and the skip
guard. Until a release is recent enough for it (0.2.0 or later: 0.1.0
predates OIDC sign-in and these migrations), it upgrades from the newest main
build and warns.

### Verifying an image

Every image index and chart is signed with cosign, keyless: the certificate
names the workflow that signed it. A main build ("Rust images"):

```bash
cosign verify ghcr.io/weldsuite/weldsuite:sha-<12> \
  --certificate-identity-regexp '^https://github\.com/weldsuite/weldsuite/\.github/workflows/rust-images(-arm64)?\.yml@refs/heads/main$' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

A release ("Rust release"), and its chart:

```bash
cosign verify ghcr.io/weldsuite/weldsuite:1.4.0 \
  --certificate-identity https://github.com/weldsuite/weldsuite/.github/workflows/rust-release.yml@refs/heads/main \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
cosign verify ghcr.io/weldsuite/releases/weldsuite:1.4.0 \
  --certificate-identity https://github.com/weldsuite/weldsuite/.github/workflows/rust-release.yml@refs/heads/main \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

GitHub's build provenance, for every index:

```bash
gh attestation verify oci://ghcr.io/weldsuite/weldsuite:1.4.0 --repo weldsuite/weldsuite
```

Each platform's image has an SPDX SBOM from syft as a signed attestation
(a release also attaches them all, `weldsuite-<version>-sbom.tar.gz`). It
lists the image's packages, not the files each package owns:

```bash
digest="$(docker buildx imagetools inspect ghcr.io/weldsuite/weldsuite:1.4.0 --raw \
  | jq -r '.manifests[] | select(.platform.architecture == "arm64") | .digest')"
cosign verify-attestation --type spdxjson ghcr.io/weldsuite/weldsuite@"$digest" \
  --certificate-identity-regexp '^https://github\.com/weldsuite/weldsuite/\.github/workflows/rust-images(-arm64)?\.yml@refs/heads/main$' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  | jq -r .payload | base64 -d | jq .predicate
```

## WeldMeet on LiveKit

Global's meetings run on Cloudflare RealtimeKit; the Kubernetes editions run
them on a LiveKit server (Apache-2.0) that the install provides. Same API,
same call UI:

- **Server.** With `VIDEO_PROVIDER=livekit` (chart: `config.video`) the meet
  module creates rooms over LiveKit's `RoomService`, and the session start
  and join routes answer a LiveKit join token as `authToken`. The token
  follows the RealtimeKit preset it stands for: the host's carries
  `roomAdmin` on its room, a waiting guest's grants nothing and carries the
  `weldsuite.waiting` attribute (`crates/video-rooms/src/livekit.rs`).
  `/config.json` tells the platform `videoProvider: "livekit"` and `videoUrl`
  (`LIVEKIT_URL`). LiveKit's webhook (`/api/webhooks/livekit`) keeps presence
  and ends the session when the room closes.
- **Client.** `@weldsuite/weldmeet-ui/providers/livekit` is a LiveKit client
  (`livekit-client`, pinned) behind the RealtimeKit client surface the
  WeldMeet UI is written against, so the platform's call context, the
  meeting overlay and the meeting portal keep one UI and pick the client by
  provider (`apps/web/platform/lib/video-provider.ts`; the portal by its join
  answer). Global has no `/config.json` and never loads it. Covered: join and
  leave with reconnects, camera, microphone, screen share (with its audio),
  device switching, the participant grid and active speaker, connection
  quality, hand raise, host-control updates and the meeting tools (timer,
  Q&A, breakout rooms) over reliable data packets, the waiting room (the host
  admits with `UpdateParticipant`, rejects with `RemoveParticipant`), host
  mute and remove (`MutePublishedTrack`, `RemoveParticipant` with the host's
  token; the server-side removal and "end for all" go through the meet API
  as on Global), and noise suppression (DeepFilterNet3, RNNoise while it
  loads; the same `getUserMedia` patch). Not on LiveKit, hidden there: recording and transcripts
  (`meet-recordings`, `meet-transcription`), RealtimeKit's live transcript,
  captions, translation, polls and live stream (the tools panel leaves out
  what the client lacks), and background effects (RealtimeKit video
  middlewares). The in-meeting chat is the meet API's, as on Global.
- **Meeting portal (guests).** Its join route mints the guest's LiveKit token
  itself (`@weldsuite/meet-domain/livekit`, the claims above) when it runs
  with `VIDEO_PROVIDER=livekit`, `LIVEKIT_URL`, `LIVEKIT_API_KEY` and
  `LIVEKIT_API_SECRET`, and tells the guest's client where to connect. The
  portal is not part of this chart yet: it reads the tenant databases and
  calls the realtime worker directly (see its `lib/`).

What a cluster needs. This chart does not deploy it; the EU cluster gets
all of it from Flux (`deploy/flux/infrastructure/video`, runbook
`deploy/hetzner/README.md`, "Video"), on two of the general workers:

1. A LiveKit server (`livekit/livekit-server`, v1.13 or later for the pinned
   `livekit-client`; the official `livekit/livekit-server` Helm chart, or
   the image as a Deployment). One replica is enough to start; more need
   Valkey (`redis:` in its config) for routing. It needs public UDP for media
   (`rtc.port_range_start`/`_end` or a single `rtc.udp_port` with
   `use_external_ip: true`, or the node's IP), TCP 7881 as the fallback, and
   its HTTP/WebSocket port 7880 behind the ingress as `wss://livekit.<domain>`.
   Run it with `hostNetwork` or a LoadBalancer for the UDP range: media does
   not go through an HTTP ingress.
2. TURN for clients behind strict firewalls: LiveKit's embedded TURN
   (`turn.enabled`, TLS on 443 or 5349 with a certificate for
   `turn.<domain>`), or a coturn next to it.
3. Its config: one API key pair (`keys:`), the same pair in the WeldSuite
   Secret (`LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`), and
   `webhook.urls: [https://<weldsuite host>/api/webhooks/livekit]` signed
   with that key (`webhook.api_key`).
4. The chart: `config.video.provider: livekit`, `config.video.livekit.url:
   wss://livekit.<domain>`, and `apiUrl` when the server reaches LiveKit's
   API inside the cluster (`http://livekit.livekit:7880`); the network policy
   must let the server out to it.
5. Recording later is LiveKit Egress (and its own deployment), writing into
   the files store, where recordings already play from; not built
   (`meet-recordings`).

Checked locally against `livekit/livekit-server:v1.13.10` (`--config` with
`node_ip: 127.0.0.1`, a webhook to the server) and this server with
`VIDEO_PROVIDER=livekit`: tokens from the session start and join routes,
three Chrome pages on the LiveKit client (host, member, a waiting guest
minted as the portal mints it): media both ways, broadcasts, camera on and
off, the waiting room with admit, host mute and remove, end for all, and the
webhook keeping the session. v1.9 servers are too old for the pinned client
(its `/rtc/v1` signalling and negotiation time out).

## AI

Global runs every model call through `@weldsuite/ai` and the Cloudflare AI
Gateway. The Kubernetes editions run them through `crates/ai`
(`weldsuite-ai`, ADR AI-012, `weldsuite-documentation/plans/eu-ai-mistral.md`): Mistral as the
EU edition's install provider (chat, structured output, OCR, embeddings,
transcription), a self-hosted install's own OpenAI-compatible endpoint
(`compat`), and Anthropic and OpenAI only for workspaces whose admin opts in,
labelled "outside the EU".

- **Configuration** (`crates/ai/src/config.rs`, chart `config.ai`):
  `AI_DEFAULT_PROVIDER` (`mistral`, `compat`, or empty: AI off),
  `AI_MISTRAL_BASE_URL`, `AI_OPTIN_ANTHROPIC` / `AI_OPTIN_OPENAI` (key sources
  workspaces may use: `weldsuite`, `own`), `AI_ANTHROPIC_BASE_URL`,
  `AI_OPENAI_BASE_URL`, `AI_COMPAT_BASE_URL` / `_REGION` / `_MODEL` /
  `_EMBED_MODEL`, `AI_FALLBACK_MODEL`, `AI_CREDIT_GATE`, `AI_BILLING`,
  `AI_WORKSPACE_CONCURRENCY`; the keys `MISTRAL_API_KEY`, `ANTHROPIC_API_KEY`,
  `OPENAI_API_KEY`, `AI_COMPAT_API_KEY` and `AI_KEYS_ENCRYPTION_KEY` (64 hex,
  seals workspaces' own keys). `serve`, `consume` and every cron job read it
  with their other settings, and an inconsistent combination stops the start
  with every problem named: an install provider without its key or endpoint,
  a key source a provider can't serve, a fallback model outside the EU.
- **`/config.json`** carries `ai: { defaultProvider, providers: [{ id,
  region, keySources }] }` when a provider is configured. Without one the AI
  features (`edition.rs`, `AI_FEATURES`: `mail-ai`, `weldconnect-ai`,
  `books-ocr`, `desk-ai`, `forms-ai`, `search-reindex`, `assistant-ai`,
  `agent-ai`) are listed as unavailable and WeldAgent's module isn't offered.
  `meet-transcription` stays listed while there are no recordings, and
  `agent-sandbox` while the install has no sandbox (below).
- **Roles.** `serve` builds one `weldsuite_ai::Ai` (`bins/weldsuite/src/ai.rs`)
  over a plain HTTP client, with the workspaces' AI settings cached in Valkey,
  and keeps it in `AppState::ai`; `consume` builds its own the same way, and a
  cron job that needs one calls `crate::ai::build(&config.ai, infra.cache.clone())?`.
  Durable jobs run inside `serve`, on its `AppState`.
- **In a route** take the request's AI first, then the app's:
  `crate::ai::for_request(state.ai.as_ref(), &parts.extensions)` in this crate;
  in a module crate whose state holds `ai: Option<weldsuite_ai::Ai>`,
  `parts.extensions.get::<weldsuite_ai::Ai>().or(state.ai.as_ref()).filter(|ai| ai.enabled()).cloned()`.
  `None` answers as the worker without its model (503 `ai_unavailable`, or
  the route's own fallback). A release build never puts an `Ai` on a request.
- **Workspace settings** (`/api/ai-settings`, core platform, Rust only: no
  TypeScript twin and no conformance suite; mounted only when `AppState::ai`
  is set). `GET` (any member) answers the effective policy the settings page
  and every model picker read: providers with region, key sources and who
  enabled them, the default, and per feature its override, effective target
  and allowed models; `ai:manage` also gets each provider's key status (hint,
  `ok`/`failing`, last error) and `canManage`. `PUT` (`ai:manage`) takes
  `providers`, `defaultProvider` and `featureOverrides`: only Anthropic and
  OpenAI can be switched, with a key source the install offers; enabling one
  outside the EU needs `acknowledgedOutsideEu` (400
  `OUTSIDE_EU_NOT_ACKNOWLEDGED`) and emails the workspace owners
  (`ai.provider-enabled`, naming who; a mail failure is logged, never
  raised); the default must be enabled; overrides are checked with
  `policy::allows` (a fixed feature or a disabled provider is a 400);
  disabling keeps the own key; `own` keys may be chosen before one is stored
  (the provider just isn't routed to). `PUT|POST|DELETE /keys/:provider[/test]`
  check, seal (AAD-bound to workspace and provider), test and remove an own
  key (422 `AI_KEY_REJECTED` when the provider refuses it, 404 without a
  key); `GET /usage` is this and last month per provider and feature. Events
  `ai_settings:updated`, `ai_provider_key:set`, `ai_provider_key:removed`; a
  key is never in a response, an event, a log line or an error.
- **`weldsuite doctor`** checks the configuration and the master database,
  then each provider key the install holds (a model list, free) and the
  install provider's default chat models (one token each, unmetered;
  `--no-model-calls` skips them).

### WeldAgent's sandbox

On Global, Claude Managed Agents run an agent's sandbox (`computer:use`) and
web tools (`browser:use`) at Anthropic. The Kubernetes editions run them on
the install's own cluster: `crates/sandbox` (`weldsuite-sandbox`), the image
`rust/deploy/sandbox`, the chart's `sandbox` and `searxng` sections
(`weldsuite-documentation/plans/eu-ai-mistral.md`, phase 5, "The EU sandbox").

- **Pods.** One per agent conversation (or run) in the `weldsuite-sandbox`
  namespace, under gVisor (`RuntimeClass gvisor`), with no service-account
  token, a read-only root, CPU/memory/disk limits, an idle timeout (the agent
  in the pod exits) and a hard lifetime (`activeDeadlineSeconds`). The
  server creates, reuses and deletes them through the Kubernetes REST API
  (`kube.rs`, the in-cluster token; the chart's Role allows pods
  get/list/create/delete in that namespace only, and its admission policy
  admits only the sandbox's pod shape). `weldsuite cron sandbox-cleanup`
  deletes what is done.
- **Fail closed.** Before the first sandbox of a process (and hourly) is
  handed out, the agent in it tries to reach the metadata service and the
  Kubernetes API; if anything answers, the namespace's NetworkPolicy isn't
  enforced and no sandbox is handed out (`service.rs`). `weldsuite doctor`
  runs the same check in a throwaway sandbox.
- **The agent in the pod** (`rust/deploy/sandbox/agent`, Node without
  dependencies): commands, files under `/workspace`, Python/JavaScript, page
  fetches as text, Chromium over the DevTools protocol, an X desktop for
  computer use, and the isolation self-test, behind a per-pod token
  (`HMAC(SANDBOX_TOKEN_SECRET, pod name)`; the pod holds only its digest).
  `node --test test/*.test.mjs` there.
- **Tools** (`tools.rs`, registered by `weldsuite-agent` behind the grants):
  `computer_exec`, `computer_read_file`, `computer_write_file`,
  `computer_list_files`, `computer_run_code`, `computer_use` (only when the
  turn's model has the `computer_use` capability: the Claude 5.5 models and
  GPT-5, never Mistral), `web_search` (the cluster's SearXNG), `web_fetch`,
  `browser_open`, `browser_act`, `browser_close` (from the pod, never from
  the server). Outputs are data: cleaned, capped, web text marked untrusted,
  screenshots returned as images. The loop runs them with
  `tools::execute_tool_with` and a `tools::SandboxAccess` for the turn.
- **Configuration** (`crates/sandbox/src/config.rs`, chart `sandbox`):
  `SANDBOX_ENABLED`, `SANDBOX_NAMESPACE`, `SANDBOX_IMAGE`,
  `SANDBOX_RUNTIME_CLASS`, `SANDBOX_CPU` / `_CPU_REQUEST` / `_MEMORY` /
  `_DISK`, `SANDBOX_IDLE_TIMEOUT_SECONDS`, `SANDBOX_MAX_LIFETIME_SECONDS`,
  `SANDBOX_MAX_PER_WORKSPACE`, `SANDBOX_MAX_TOTAL`, `SANDBOX_DNS`,
  `SANDBOX_EGRESS_PROBES`, `SANDBOX_NODE_SELECTOR`, `SANDBOX_TOLERATIONS`,
  `SANDBOX_REQUIRE_ISOLATION`, the secret `SANDBOX_TOKEN_SECRET`, and
  `SEARXNG_URL` (chart `searxng`). Without `SANDBOX_ENABLED` the grants aren't
  offered and `/config.json` lists `agent-sandbox` as unavailable.

## WeldMerge security scanning

SBOMs, dependency vulnerabilities, secrets and code findings for connected
repositories (ADRs MERGE-007 and MERGE-008; the module's side is
`modules/merge/src/security`, the protocol `crates/merge-scan`, the scanner
binary `bins/weldsuite-scanner`). Off until configured: a scan then fails with
`scanner_unavailable`.

- **Scanner pods** (`crates/sandbox/src/scanner.rs`, `scanner_config.rs`): one
  per scan in the `weldsuite-scanner` namespace, the sandbox's isolation
  (gVisor, no service-account token, read-only root, uid 1000) plus no egress
  at all. The server (`bins/weldsuite/src/merge_security.rs`) uploads the
  snapshot (streamed: `DynOutboundHttp::send_body_stream`), starts the scan
  and polls; pods are counted by label (`MERGE_SCANNER_MAX_PER_WORKSPACE`,
  `_MAX_TOTAL`, a full pool answers busy). The isolation probe (`/v1/probe`)
  must find nothing reachable, else no pod is used, unless
  `MERGE_SCANNER_REQUIRE_ISOLATION=false`. `weldsuite cron sandbox-cleanup`
  sweeps leftover scanner pods too.
- **Configuration** (chart `scanner`): `MERGE_SCANNER_IMAGE` (switches it on),
  `_NAMESPACE`, `_IMAGE_PULL_SECRET`, `_RUNTIME_CLASS`, `_CPU` / `_CPU_REQUEST` /
  `_MEMORY` / `_DISK`, `_IDLE_TIMEOUT_SECONDS`, `_MAX_LIFETIME_SECONDS`,
  `_START_TIMEOUT_SECONDS`, `_MAX_PER_WORKSPACE`, `_MAX_TOTAL`, `_EGRESS_PROBES`,
  `_NODE_SELECTOR`, `_TOLERATIONS`, `_REQUIRE_ISOLATION`, `_KUBE_*`;
  `MERGE_SCAN_MAX_ARCHIVE_BYTES` / `_EXTRACTED_BYTES` / `_FILES`;
  `MERGE_VULNDB_URL`; the secrets `MERGE_SCANNER_TOKEN_SECRET` (falls back to
  `SANDBOX_TOKEN_SECRET`), `MERGE_SECRET_FINGERPRINT_KEY` (secret findings are
  kept as keyed fingerprints; at least 32 characters) and `MERGE_VULNDB_TOKEN`;
  `MERGE_SECURITY_MAX_REPOSITORIES` and `_MAX_SCANS_PER_HOUR`.
- **merge-vulndb**: a Deployment of the scanner image (`vulndb serve`, 5Gi
  volume) mirroring OSV, EPSS, KEV and EUVD hourly; the only part with
  internet egress. `weldsuite admin merge-vulndb status` shows the snapshot,
  `import <file>` loads an air-gapped bundle (`MERGE_VULNDB_REFRESH=false`).
- **Jobs**: `merge.scan` and `merge.rematch` run on Restate (in `serve`), or in
  the cron process without it; `weldsuite cron merge-security-sweep` starts the
  due ones. `weldsuite doctor` checks the settings, the Role, the isolation
  (unless `--no-sandbox-probe`), merge-vulndb and the snapshot's age (warns
  after 24 hours).

## Plan billing

The EU edition sells plans and seats through Mollie (ADR BILL-014; Global
keeps Stripe). `BILLING_PROVIDER=mollie` turns it on: `/config.json` then
offers `billing` and says `billingProvider: "mollie"`, which switches the
platform to Mollie's flows (payment methods by hosted checkout, the
checkout return page, billing details before checkout). A self-hosted
install leaves it off: its seats and modules come from its licence.

- **The record is master.** Plan, seats, cycle, period and status stay on
  `workspaces`; `billing_accounts` holds the Mollie customer, the default
  mandate, the seat price the period was bought at, the monthly anchor and
  what waits for the period end. `billing_payments` (provider `mollie`) has
  one row per intended charge, written before Mollie is called and keyed so
  a retry never charges twice; its id is Mollie's idempotency key.
- **Prices** are the master `plans` rows in EUR, excluding VAT:
  `price_monthly` per seat per month, `price_yearly` per seat per year (0:
  twelve months). A paid plan priced at 0 is on request. Paid plans should
  have `included_users = 0`: a workspace billed through Mollie may have
  exactly the seats it bought (`weldsuite-core-team`'s seat limit), within
  `max_users`.
- **Checkout** (`POST /api/billing/checkout`) needs the billing details
  (Settings → Business: name, address, country; 400
  `BILLING_DETAILS_REQUIRED` otherwise) and is a first payment on Mollie's
  hosted checkout; paying starts the period, stores the mandate, grants the
  plan's monthly credits and writes the seat cap.
- **Changes**: more seats or a dearer plan are charged now, prorated by day
  (today included), on the mandate (or a hosted checkout when it can't be
  charged); fewer seats, a cheaper plan and another cycle wait for the
  period end; cancelling ends the plan then. Nothing is refunded for part of
  a period.
- **VAT** per customer, from the issuer's country (`BILLING_SELLER_COUNTRY`,
  NL): the domestic rate; 0% reverse charge for an EU business whose VAT
  number VIES accepts (while VIES can't be reached, VAT is charged);
  for other EU customers the issuer country's rate, or their own country's
  through OSS once `BILLING_OSS_REGISTERED=true`; none outside the EU.
  Rates: `modules/core-billing/src/vat.rs`. `GET /api/billing/vat` (Rust only, `billing:read`) answers the same decision
  before a checkout: the billing country, the VAT number and what VIES said
  of it, the treatment and the rate, or the details still missing. The
  platform's checkout summary shows it with the VAT and the total including
  VAT, and links the VAT number to the billing details.
- **The subscription** (`GET /api/billing/subscription`) adds
  `pricePerCycle` (cents before VAT: the seat price the period was bought at
  times the seats) and `currency` while a paid period runs; Global's has
  neither, and the platform falls back to the plan there.
- **Invoices** are WeldBooks invoices in WeldSuite's own workspace
  (`BILLING_ISSUER_WORKSPACE_ID`, entity `BILLING_ISSUER_ENTITY_ID` or its
  first), issued as the system user once a payment is paid (never before,
  so an abandoned checkout leaves nothing to credit), with the payment
  recorded and the printable invoice copied into the files bucket
  (`/api/billing/invoices/:id/document`). The issuer needs the entity set
  up (address, VAT number, invoice numbering); an invoice it can't issue is
  retried by the renewal job and never skipped.
- **Invoice email**: once an invoice is issued, for every kind of paid
  charge, the billing owners (the billing email and the organization
  admins) get "Your WeldSuite invoice" (`billing.invoice`, system mail):
  number, date, total including VAT, the VAT line (rate, reverse charge or
  none outside the EU) and a link to Settings › Billing, where the invoice
  opens. No attachment: the printable invoice is HTML, which mail filters
  treat as phishing, and only a member with `billing:read` may open it.
  WeldBooks never sends it itself (`auto_send` off). Sent once per invoice:
  the charge row's `metadata.invoiceMail` is `due` when the invoice is
  mirrored and `sent` once a sender claims it; a send nobody took (or one
  with no mailer configured) stays due for the renewal job, which gives up
  after 24 tries (`failed`). Invoices from before this email have no mark
  and are never sent.
- **`weldsuite cron billing-renewals`** (hourly, chart
  `cron.jobs.billing-renewals`): charges every anchor that came (the plan
  when its period ends, after the change scheduled for then; the monthly
  plan credits on every anchor, yearly plans included), ends comps
  (BILL-011) and past-due plans, sends the reminders, and issues and emails
  invoices still owed.
- **Past due**: a charge that fails makes the plan `past_due` and emails the
  billing owners (the billing email and the organization admins) a signed
  pay link (`BILLING_PAY_LINK_KEY`, `/public/billing/pay/:token`); halfway
  through the grace period (`BILLING_GRACE_DAYS`, 14) a reminder, then the
  plan ends on Free (`applySubscriptionEnded`). Saving a new payment method
  charges the open amount again at once.
- **No payment method yet** (`modules/core-billing/src/payment_method.rs`):
  workspaces that move from Global keep their plan but not their Stripe
  card, so their account has no mandate. `BILLING_RENEWAL_NOTICE_DAYS` (14)
  before the renewal the billing owners get one email (`billing.dunning`,
  `upcoming`; the renewal it was sent for is kept in
  `billing_accounts.dunning_reminded_at`, claimed before sending, so
  overlapping runs send it once), and `GET /api/billing/subscription`
  answers `paymentMethodRequired: { dueAt, pastDue }`, which the platform
  shows billing managers as a banner. A renewal refused for want of a
  mandate words its failure email and reminder as "add a payment method";
  the pay link creates the Mollie customer when there is none yet.
- **Private people** (`modules/core-billing/src/consumer.rs`; workspaces with
  `audience = personal` only, a draft under legal review): the first charge
  waits until the 14 days of the right of withdrawal are over (the last day
  moves past weekends and the holidays of the Netherlands and Belgium);
  `POST /api/billing/withdraw` ends the contract and pays everything back,
  `POST /api/billing/end-now` stops a yearly plan after its first year and
  pays the unused days back; a yearly plan's owners are emailed 30 days before
  each renewal. The order, a withdrawal, a stop and that reminder are one email
  (`billing.order`). What a charge gives back is a mark on its
  `billing_payments` row (`metadata.consumerRefund`), sent to Mollie at once
  and retried by the hourly run; an unsent email is `metadata.consumerMail`.
  `BILLING_CONSUMER_CONTACT` is where a withdrawal can be emailed to
  (`support@weldsuite.eu`), `BILLING_CONSUMER_TERMS_URL` the page of the terms
  the emails link to (none by default).
- **Extras** (`modules/core-billing/src/extras.rs`): members and storage by
  the month on top of a plan, for the plans whose `features.extras` states them
  (`{ "member": { "price": 200, "max": 4 }, "storage100": …, "storage500": … }`,
  cents, VAT as the plan's price). `POST /api/billing/extras` takes the
  quantity wanted. More is charged at once for the rest of the month and is
  there when Mollie accepts the payment; not during a trial. Fewer applies on
  the next monthly anchor, which bills the extras of a yearly plan too; a
  private person who ordered one less than 14 days ago withdraws from it by
  lowering the quantity, and gets it paid back at once
  (`billing_payments.metadata.extraRefunds`, retried by the hourly run). What
  a workspace has is `billing_accounts.extras`, what it will have
  `scheduled_extras`; the member and storage limits add them
  (`crates/core-domain/src/plan_extras.rs`). A `max` of 0 stops the sale; an
  extra the plan no longer states ends at the next anchor.
- **Staff**: `weldsuite admin billing show|comp|uncomp|refund|retry-now`
  (see "Staff work").

Settings: `BILLING_PROVIDER`, `MOLLIE_API_KEY` (and the top-up's
`MOLLIE_WEBHOOK_URL`, `MOLLIE_API_URL`), `BILLING_ISSUER_WORKSPACE_ID`,
`BILLING_ISSUER_ENTITY_ID`, `BILLING_PAY_LINK_KEY`, `BILLING_SELLER_COUNTRY`,
`BILLING_OSS_REGISTERED`, `BILLING_GRACE_DAYS`,
`BILLING_RENEWAL_NOTICE_DAYS`, `BILLING_RETURN_URL`,
`BILLING_CONSUMER_CONTACT`, `BILLING_CONSUMER_TERMS_URL`, and `PUBLIC_URL` for
the links. `WALLET_RULES` (`shadow`, the default, or
`live`; chart `config.billing.walletRules`) runs the wallet rules of ADR
BILL-018 (`crates/core-domain/src/wallet.rs`). The wallet holds plan tokens
(`workspace_credits.plan_tokens`, spent first) and bought tokens (the rest of
the balance, which alone pay for purchases), and never goes below zero: usage
that already happened takes what the wallet holds and writes the rest off
(BILL-019). Under `shadow` a paid plan's grant stays its flat
`monthly_credits` and nothing expires. What the live rules would have granted
and expired is logged at each paid anchor ("billing: wallet rules shadow
grant", and "… shadow change" for seats or a plan changed mid-period), and
kept in the grant's ledger metadata when there is a grant; a plan whose
`monthly_credits` is 0 writes no ledger row. Under `live` a paid plan grants
`includedTokensPerSeat` × its seats on each anchor (prorated for seats added
in a period), the plan tokens left expire first, and an unpaid plan gets its
tokens per member on the wallet's first use in each calendar month, with no
job iterating workspaces.
`METERS_ENFORCE` (chart `config.billing.metersEnforce`) is the usage meters'
switch (ADR BILL-017, `crates/core-domain/src/meters.rs`): workflow runs (CRM
sequences included), signature requests, emails and form responses count per
workspace and calendar month in master's `usage_meters`, against the plan's
`limits.meters`. Empty or `false` (the default) only counts; WeldForms keeps
refusing responses where the plan stops. `true` enforces every meter, or a
comma-separated list of meter keys some of them: past the allowance a plan
that spends prepays each block of use from the wallet (plan tokens first),
and one that stops refuses with 402 `USAGE_LIMIT_REACHED`. The renewal job
emails the billing owners at 80% and 100% of an enforced allowance, once a
month. A meter that can't read master or Valkey lets the use through.
`COUNTS_ENFORCE` (chart `config.billing.countsEnforce`, the same syntax with
count keys) is the switch of the plan's `limits.counts`
(`crates/core-domain/src/plan_counts.rs`): how many email domains, shared
mailboxes, DNS zones, active workflows, social profiles, warehouses, online
stores, companies and bank connections a workspace may have. One more past an
enforced limit is refused with 403 `PLAN_LIMIT_REACHED`; one that isn't
enforced is logged ("[plan-counts] shadow: would have refused one more"). What
a workspace already has always stays, and a count that can't be read lets the
request through. A domain bought or registered at WeldSuite is never refused
for its DNS zone.
`limits.historyDays` of the plan row (`crates/core-domain/src/plan_history.rs`)
has no switch: it is how many days of the audit log, workflow runs, chat and
document versions lists and searches show, on the platform and the public API.
Nothing is deleted, an item still opens by its own address, and a row that
doesn't state it shows everything.
A plan for private people (`audience: personal`) doesn't wait for either
switch: its meters are always enforced, and so are the counts its plan row
states.
`UNUSED_FREE_DELETION` (chart `config.billing.unusedFreeDeletion`, default
`false`) turns on the clean-up of unused workspaces on the free plan of
private people (`personal-free`, `modules/core-onboarding/src/unused_free.rs`)
in the daily `workspace-deletion` job: nobody used one for a year, and its
members were emailed 60 and 14 days before, so it is deleted for good. One
visit calls it off. When a workspace was last used is kept in master's
`workspace_due_index` (kind `free_unused`), written whether the switch is on
or not; off, the job reports how many are due (`unusedFree.due`) and does
nothing else.
`STOREFRONT_FEE` (`off`, `shadow`, the default, or `live`; chart
`config.billing.storefrontFee`) is WeldCommerce's storefront transaction fee
(ADR COM-015, `crates/core-domain/src/storefront_fee.rs`): the plan's
`storefrontFeeBasisPoints` of a storefront order excluding VAT, recorded on
the payment and in master's `commerce_platform_fees` once it is paid. Under
`shadow` it only records what the fee would have been. Under `live` a shop
on Mollie Connect pays it as Mollie's application fee, which the renewal job
bills once a month (06:00 UTC) as a paid invoice, and a shop on a pasted API
key pays it from the wallet when the payment is paid (an empty wallet waives
it). A refund gives back its share of the fee as tokens.
`BILLING_PROVIDER=mollie` with one missing stops the start. Chart:
`config.billing` and `cron.jobs.billing-renewals`. Credit top-ups join plan
billing: a package's price is before VAT, so `POST /api/credits/checkout`
needs the billing details, charges the price plus VAT against a `credits`
charge (`modules/core-billing/src/top_up.rs`, handed to the top-up as its
`TopUpBilling`), and a paid top-up is invoiced like a plan charge.
A mailbox connected to WeldReach is never charged for. When the plan ends the
mailboxes pause (WeldReach's billing status `canceled`) until a paid plan or a
comp resumes them. Not yet on Mollie: domains, phone numbers, paid apps and the SSO add-on.

## Inbound mail

On Global, Cloudflare Email Routing hands each message to
`apps/workers/mail-inbound-worker`. On Kubernetes (ADR MAIL-010):

1. **Haraka** (`deploy/haraka`, the chart's `mailInbound`, off by default) is
   the MX behind a load balancer on port 25, with the PROXY protocol and
   STARTTLS (a cert-manager certificate). At `RCPT TO` it asks `serve`
   (`/internal/mail-inbound/recipients`, `MAIL_INBOUND_SECRET`): the master
   registry (MAIL-002), the exact address then the custom domain's
   catch-all sentinel, read live. 200 is 250, 404 is `550 5.1.1`, anything
   else 451.
2. It checks SPF and DKIM, evaluates DMARC and writes `Authentication-Results`
   in Cloudflare's form (`spf=` for MAIL FROM, `dkim=`, `dmarc=`, each
   present); incoming ones become `Original-Authentication-Results`.
   Nothing is rejected on those results: the spam scorer weighs them.
3. It puts the message in the mail bucket (`inbound/<date>/<uuid>.eml`) and
   publishes its key with the envelope on `mail.inbound` (`Nats-Msg-Id` =
   the key), and answers 250 only after both; else 451, so the sender retries.
4. `consume`'s `mail-inbound` subscriber (`crates/mail-inbound`) runs the
   worker's pipeline: parse (postal-mime's port), recipients, per mailbox
   the store (`resolveInbound`, spam and promotions, attachments, the
   Postgres store's ingest, the raw MIME to
   `mail/<ws>/<mailbox>/<msg>/raw.eml.gz`, without the attachments that have
   their own object),
   rules, contacts, `email:created`, each member's realtime `mail:new`,
   bell and push; it removes the spooled object, then runs the WeldDesk
   inbox fan-out (and WeldBooks', once books is in `RUST_PORTED_MODULES`;
   until then that one is a no-op). A storage failure is retried with
   backoff, then dead-lettered; a redelivery after success finds no spooled
   object and does nothing, and every mailbox ignores a Message-ID it holds.
5. **WeldReach's replies.** Each mailbox forwards its mail to
   `reply+<token>@REACH_INBOUND_DOMAIN`; with that domain's MX on Haraka and
   `REACH_INBOUND_DOMAIN` set for `serve` and `consume`, the RCPT check
   accepts the address while master `reach_routes` has an active
   `inbound_token` route for the token, and `consume` hands those
   recipients to WeldReach (`modules/reach/src/inbound`, reach-api's
   `email()` handler) before WeldMail sees the rest: the warmup screen,
   matching, the raw copy in `STORAGE`, the stop, suppression and guardrail
   effects, the CRM hand-off. A message only for WeldReach is removed from
   the spool there; what WeldReach cannot process is parked in `STORAGE`
   (`reach/<org>/_failed/<sha256>.eml`), never retried, as on Global.
   Parity: `modules/reach/tests/inbound_parity.rs` against fixtures
   reach-api wrote (`pnpm rust:reach-inbound-fixtures`, checked in CI).

**Threat protection** (Kubernetes only; Global never had it). Before any
mailbox stores a message, `consume` streams each attachment to clamd
(`CLAMD_ADDRESS`, the chart's `mailInbound.clamav`: ClamAV's official image,
freshclam inside) and checks each link (`crates/mail-domain/src/threats.rs`):
against master `mail_threat_indicators`, which `weldsuite cron
mail-threat-feeds` fills from the feeds in `MAIL_THREAT_FEEDS` (none by
default: which lists may be used commercially is the operator's call), and
against heuristics (an IP address for a host, credentials before the host, a
homograph punycode domain). An infected file is never written to a bucket;
its row keeps the name and `scan_signature`, and the message goes to Spam
with a `threats` entry, as it does for a link a feed lists. When clamd can't
be reached the message is still stored: its files wait in the mail bucket
under `mail/<ws>/<mailbox>/<msg>/quarantine/`, `scan_status` `pending`, and
the workspace is marked due (`mail_attachment_scan`) for `weldsuite cron
mail-attachment-scan`, which moves cleared files to `STORAGE` and sends a
message with an infected one to Spam. The download route answers 403
`ATTACHMENT_INFECTED` or 409 `ATTACHMENT_SCAN_PENDING`, forwards leave such
files out, the helpdesk and accounting fan-out gets nothing from a dangerous
message and no pending file, and the platform opens every link of a received
message through `/weldmail/link`, which asks `POST
/api/mail-messages/{id}/link-check` first. Without `CLAMD_ADDRESS` nothing is
scanned and attachments are stored as before.

Differences from Global, on purpose: one delivery per message with every
accepted recipient as the envelope (Cloudflare calls the worker once per
recipient, so its helpdesk and accounting fan-out ran once per recipient);
no consumer WeldMail (MAIL-008), no mailbox Durable Object (MAIL-010), and
the auto-labels as one structured `classify` call on `weldsuite-ai` in place
of Global's Jev questions (`crates/mail-inbound/src/auto_label.rs`; none
without AI). Parity:
`crates/mail-inbound/tests/parity.rs` against fixtures the worker's own code
wrote before it was deleted.

Probes: `/livez` (the process answers), `/readyz` (the master database has
answered since the process started, and the pod is not draining: a master
failover no longer takes every pod out of the Service). `/health` keeps the
workers' JSON and pings the master on every call; the blackbox probes of
`app.` and `api.` watch it.

Not there yet in the realtime gateway: the whiteboard rooms (Flow's REST
routes are ported, its collaborative rooms are not; WeldDocs' document rooms
run in the collab-rooms service, `docs/collab-rooms.md`), and the
support side of support rooms
(WeldSuite staff on the admin console stay on Global; `crates/realtime`'s
docs have the design).

Not there yet: group-claim workspaces for a
customer's own provider (P7: with `IDENTITY_PROVIDER=oidc` a groups claim
makes nobody a member, people join by invitation), the Neon API fallback for a workspace without a stored `database_url` (the
Kubernetes editions always store it) and Clerk member linking on
`/api/me/permissions`. (`feature_flag_overrides`, the table that
`FEATURE_FLAGS=master-db` reads, is set with `weldsuite admin flags`.)

## Rules

- **Lints are workspace-wide** (`[workspace.lints]` in `Cargo.toml`): `unsafe`
  is forbidden and clippy's pedantic group is on. Every crate opts in with
  `[lints] workspace = true`.
- **Dependency versions live in `[workspace.dependencies]`**; crates use
  `dep = { workspace = true }`.
- **A new licence in `deny.toml` is a licensing decision.** The backend ships
  under AGPL-3.0-only (OPS-002); say why in the PR.
- **Module crates never depend on each other**, only on shared crates. This is
  how the module boundaries of API-004 are enforced in Rust.
- **Routes keep their contract**: paths, bodies, status codes, messages and
  side effects are what the frontends, the mobile apps, the SDKs and the
  public API rely on. A route's tests and the frozen parity fixtures are the
  judge.
- **Bumping the toolchain** is its own PR: `rust-toolchain.toml` and
  `rust-version` in `Cargo.toml` together.
