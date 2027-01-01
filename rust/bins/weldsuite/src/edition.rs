//! Edition flags (P4 work package 4.F3): what `/config.json` tells the
//! platform about this deployment besides its API, so a Kubernetes install
//! never shows a screen its backend can't serve.
//!
//! - `edition`: which Kubernetes edition this is (`EDITION`).
//! - `unavailableFeatures`: what this backend lacks even inside the modules
//!   it serves ([`UNAVAILABLE_FEATURES`]). The modules themselves come from
//!   the catalog (`RUST_PORTED_MODULES`), so neither list is configuration:
//!   both follow the code, and a port removes its entry here. Some entries
//!   follow the deployment instead: [`AI_FEATURES`], when it has no AI
//!   provider (`AI_DEFAULT_PROVIDER`); [`MAIL_DOMAINS_FEATURE`], when it has no
//!   MX for customer domains (`MAIL_MX_HOST`); [`MAIL_FREE_ADDRESSES_FEATURE`],
//!   when it also has no free-address domain of its own (`WELDMAIL_DOMAIN`);
//!   [`COLLAB_ROOMS_FEATURE`], when no collab-rooms service is configured
//!   (`COLLAB_ROOMS_URLS`); [`CREDIT_TOP_UP_FEATURE`], without Mollie
//!   (`MOLLIE_API_KEY`); [`CHAT_CALLS_FEATURE`], without a video provider
//!   (`weldsuite_video_rooms::configured`); [`AGENT_SANDBOX_FEATURE`], without WeldAgent's
//!   sandbox (`SANDBOX_ENABLED`); [`PANEL_ANALYTICS_FEATURE`], without
//!   WeldPanel's store (`S3_BUCKET_PANEL`); [`SSO_CONNECTIONS_FEATURE`],
//!   unless WeldID is the identity provider (`IDENTITY_PROVIDER=weldid`);
//!   [`PHONE_NUMBER_PURCHASE_FEATURE`], without DIDWW (`DIDWW_*`);
//!   [`BOOKS_PEPPOL_FEATURE`], without a Peppol access point (`PEPPOL_*`);
//!   [`GOOGLE_CALENDAR_SYNC_FEATURE`], without Google's OAuth client for it
//!   (`GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET`);
//!   [`MICROSOFT_CALENDAR_SYNC_FEATURE`], without the Microsoft app
//!   (`MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`);
//!   [`HUBSPOT_SYNC_FEATURE`], without the `HubSpot` app
//!   (`HUBSPOT_CLIENT_ID`, `HUBSPOT_CLIENT_SECRET`);
//!   [`CALL_RECORDING_FEATURE`], without the call engine's recorder
//!   (`LIVEKIT_EGRESS_ENABLED`) and the private bucket,
//!   [`CALL_INBOUND_FEATURE`], without the inbound trunk, the call worker and
//!   the private bucket, and
//!   [`CALL_TRANSCRIPTION_FEATURE`], without those or an AI provider;
//!   [`CALL_VOICE_AGENT_FEATURE`], unless switched on
//!   (`CALL_VOICE_AGENT_ENABLED`), with inbound calls and an AI provider that
//!   speaks;
//!   [`AGENT_REPLY_REPORTS_FEATURE`], outside WeldSuite's own install;
//!   [`DOMAIN_PURCHASE_FEATURE`], without plan billing, Realtime Register,
//!   its contact handle and Hetzner's DNS;
//!   [`BOOKS_PUBLIC_LINK_FEATURE`], without the pay portal's address
//!   (`PAY_PORTAL_PUBLIC_URL`); and [`OUTSIDE_EU_SERVICES_FEATURE`], unless
//!   this is the EU edition.
//! - `ai`: the install's AI providers, with their region and the key sources
//!   a workspace may use (`weldsuite_ai::AiConfig::describe`), when it has
//!   one. The platform shows the AI settings page and the region labels from
//!   it.
//! - `env`: public settings the platform would otherwise bake in at build
//!   time, by their `VITE_*` name (`PUBLIC_ENV`), limited to
//!   [`PUBLIC_ENV_KEYS`] because the document is public.
//! - `videoProvider` and `videoUrl`: which client joins WeldMeet rooms
//!   (`livekit` or `realtimekit`) and the `LiveKit` server it connects to,
//!   from the same `VIDEO_PROVIDER`/`LIVEKIT_URL` the meet module reads
//!   (`weldsuite_video_rooms::client_settings`).
//! - `mobile.minVersions`: the oldest version of each native app that still
//!   works with this server (`MOBILE_MIN_VERSIONS`); an older app asks to be
//!   updated. Left out when none is set.
//!
//! The platform reads them in `apps/web/platform/lib/edition.ts` and
//! `lib/runtime-config.ts`. Global serves no `/config.json` and offers
//! everything.

use std::collections::BTreeMap;

use serde_json::{Value, json};
use weldsuite_video_rooms::ClientSettings;

/// The Kubernetes edition (`EDITION`): `self-hosted` (the default) or `eu`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Edition {
    /// WeldSuite's EU edition, on EU-only infrastructure.
    Eu,
    /// A customer's own install.
    SelfHosted,
}

impl Edition {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Eu => "eu",
            Self::SelfHosted => "self-hosted",
        }
    }
}

/// Features the Rust backend lacks inside the modules it serves; the platform
/// hides them (`EditionFeature` in `apps/web/platform/lib/edition.ts`).
pub(crate) const UNAVAILABLE_FEATURES: &[&str] = &[
    // Paid WeldApps: their subscriptions and developer payouts are Stripe's.
    "paid-apps",
    // `POST /api/company-logos/resolve` (crm-api) fetches each company's
    // website and keeps the logo in R2; not served, so avatars keep initials.
    "company-logos",
    // WeldDesk help center custom domains: attaching one writes a CNAME into a
    // Cloudflare zone and registers the host on the Vercel-hosted help center
    // (`/api/helpcenter-settings/domains`, its verify and delete).
    "helpcenter-custom-domains",
    // The WeldDesk help center itself: Global serves it at
    // `{slug}.welddesk.org` (apps/web/helpcenter); no Kubernetes deployment
    // runs it yet (rust/deploy/hetzner/README.md), so enabling it
    // (`POST /api/helpcenter-settings/enable`) would claim a subdomain nothing
    // answers. Articles and the widget keep working.
    "helpcenter-hosting",
    // WeldHR payroll: sending the loonaangifte over Digipoort needs the
    // worker's PKIoverheid client certificate binding. The return is filed
    // by hand and marked as filed (`POST …/filings/:id/submit` answers
    // DIGIPOORT_NOT_CONFIGURED, as the worker without the binding does).
    "payroll-digipoort",
    // WeldMeet transcripts and summaries: Whisper and the summary model run in
    // the worker's MEETING_AI Workflow, and the video provider's own
    // transcript and summary are RealtimeKit's. `POST …/recording/transcribe`
    // and `…/summarize` answer 503 as the worker without the binding does,
    // and the AI options of a live meeting need RealtimeKit. Listed whatever
    // the AI provider while `meet-recordings` is: there is nothing to
    // transcribe without a recording.
    "meet-transcription",
    // WeldMeet recordings: RealtimeKit's recorder uploads the file and the
    // worker's MEETING_RECORDING_COPY Workflow copies it into the private
    // MEETING_RECORDINGS bucket. On LiveKit that would be an Egress into the
    // files store, which isn't built: no meeting can be recorded. A recording
    // that is in the store (`weldsuite_meet::StoredRecordings`) plays,
    // downloads and deletes.
    "meet-recordings",
    // Choosing where a new workspace's data is stored: Global puts each
    // workspace's database in the Neon region picked at signup. A Kubernetes
    // install keeps every workspace in its own one cluster, so there is no
    // choice to offer (onboarding's `region` only lands in the metadata).
    "data-regions",
    // Third-party integrations not offered here yet: the CRM sync (Attio,
    // Salesforce), Slack, Discord and GitHub. The platform hides
    // their pages under Settings › Integrations. The core integrations' store
    // and accounting connectors (WooCommerce, Shopify, Moneybird, Picqer)
    // don't depend on this: `/api/connectors`, their webhooks
    // (`weldsuite_integrations::connectors`) and the `connector-catchup` and
    // `moneybird-push` cron jobs run here, so their pages stay. Google
    // Calendar's sync and HubSpot have features of their own,
    // [`GOOGLE_CALENDAR_SYNC_FEATURE`] and [`HUBSPOT_SYNC_FEATURE`].
    "integration-sync",
    // WeldCall's live call translation (`/api/desk/phone/calls/:id/translation`)
    // ran on `@weldsuite/ai`; starting, changing and stopping one answer 503.
    // It comes back with the call engine's media pipeline (phase 7 of
    // `weldsuite-documentation/plans/telephony-didww-livekit.md`).
    "desk-call-translation",
];

/// The AI features (ADR AI-012): served on the install's AI provider
/// (`AI_DEFAULT_PROVIDER`, `weldsuite_ai`), listed as unavailable only when
/// there is none, as the workers answer without their model.
pub(crate) const AI_FEATURES: &[&str] = &[
    // WeldMail AI (`/api/mail-ai`): drafts, replies, summaries, labels.
    "mail-ai",
    // WeldConnect's "Generate with AI" (`POST /api/workflows/generate`) and
    // its `ai_generate` / `ai_classify` steps.
    "weldconnect-ai",
    // WeldBooks document OCR (`POST /api/accounting-documents/:id/process`).
    "books-ocr",
    // WeldBooks: an answer or an invoice in the person's own words
    // (`/api/accounting-assistant/questions/:id/think`).
    "books-assistant-ai",
    // WeldStash: a question about the stock, an answer in someone's own words,
    // a packing slip read from a photo (`/api/stash-assistant/*`).
    "stash-assistant-ai",
    // WeldKnow: answers from the pages, what somebody tells it and the pages
    // it writes (`/api/knowledge/assistant/*`).
    "know-assistant-ai",
    // WeldCommerce: an order from an email, products from a price list, the
    // online store in words (`/api/commerce-assistant/*`), and the shopper's
    // assistant.
    "commerce-assistant-ai",
    // WeldDesk's inbox translation (`POST /api/desk/conversations/:id/translate`
    // and `/translate-reply`).
    "desk-ai",
    // WeldForms' AI (`/api/forms/ai/*` and the response summaries).
    "forms-ai",
    // `POST /api/search/reindex`: the semantic search index's embeddings.
    "search-reindex",
    // The assistant chat and drawer (`/api/ai/generate`, `/api/ai/chat`,
    // `/api/ai/chat/stream` without an agent).
    "assistant-ai",
    // WeldAgent's agents, routines and teach mode, on the Kubernetes
    // editions' own agent loop.
    "agent-ai",
    // WeldChat's clip transcripts (`POST /api/chat-clips/:channelId`, the
    // `chat.clip-transcription` job), on the install's transcription model.
    "chat-clip-transcription",
];

/// Enterprise SSO connections (`/api/sso`): the connection lives at the
/// identity provider. Global's are Clerk's SAML connections; on Kubernetes
/// only WeldID offers them (`IDENTITY_PROVIDER=weldid`, `OpenID` Connect
/// connections, ADR SEC-019). With Zitadel, or no provider, `/api/sso`
/// claims and verifies a domain but every connection change answers 502, so
/// the platform hides the page.
pub(crate) const SSO_CONNECTIONS_FEATURE: &str = "sso-connections";

/// Services outside the EU (ADR OPS-026, `/api/outside-eu-services`): on the
/// EU edition each is off until a workspace admin switches it on, and the
/// backend enforces it (`weldsuite_outside_eu`, installed in `main`). A
/// self-hosted install may use any of them, its operator's choice, so it
/// lists the settings page and the "leaves the EU" labels as unavailable.
pub(crate) const OUTSIDE_EU_SERVICES_FEATURE: &str = "outside-eu-services";

/// WeldPass's deploy-target sync (`/api/weldpass/projects/:id/credentials`
/// and `/sync-targets`), which pushes decrypted secrets to Cloudflare and
/// Vercel. Off on the EU edition for now (weldsuite-documentation
/// `plans/weldpass-eu.md`, decision 3; `weldsuite_pass::PassState::sync`):
/// those routes answer 403 `SYNC_UNAVAILABLE` and writes skip auto-sync. A
/// self-hosted install's operator decides where its data goes, so it stays
/// on there.
pub(crate) const WELDPASS_SYNC_FEATURE: &str = "weldpass-sync";

/// Whether `EDITION` turns WeldPass's sync off ([`WELDPASS_SYNC_FEATURE`]).
pub(crate) fn sync_off(edition: Option<&str>) -> bool {
    edition == Some(Edition::Eu.as_str())
}

/// WeldAgent: offered by `/config.json` only with an AI provider.
pub(crate) const AI_MODULE: &str = "agent";

/// WeldDocs, WeldSheets and WeldBoard: live editing runs in the collab-rooms
/// service (`rust/docs/collab-rooms.md`). Without `COLLAB_ROOMS_URLS` (the
/// chart's `collabRooms.enabled: false`) every route that needs a room or an
/// engine answers 503, so the platform hides the three apps.
pub(crate) const COLLAB_ROOMS_FEATURE: &str = "collab-rooms";

/// WeldCall: buying a phone number (`/api/telephony/phone-numbers/buy`, ADR
/// CALL-012) goes through DIDWW. Without its settings (`DIDWW_API_KEY`,
/// `DIDWW_CALLBACK_SECRET`, `DIDWW_CALLBACK_BASE_URL`, `DIDWW_INBOUND_TRUNK_ID`)
/// the routes answer 503 `TELEPHONY_UNAVAILABLE`, so the platform hides the
/// purchase. Whether production offers it is a deploy setting.
pub(crate) const PHONE_NUMBER_PURCHASE_FEATURE: &str = "phone-number-purchase";

/// WeldBooks' e-invoices over Peppol (`/api/peppol`, `/api/invoices/:id/peppol`)
/// go through the install's account at an access point (`PEPPOL_PROVIDER`,
/// `PEPPOL_API_KEY`). Without one the platform hides them.
pub(crate) const BOOKS_PEPPOL_FEATURE: &str = "books-peppol";

/// WeldCalendar's two-way Google Calendar sync (ADR CAL-002): the connect
/// flow (`/api/integrations/connections/google_calendar/authorize` and its
/// callback), the `integrations.crm-sync` job, Google's watch webhook
/// (`/webhook/gcal/:id`), the `crm-due` sweep and the push of WeldCalendar's
/// changes. All of it runs here; it needs the install's Google OAuth client
/// (`GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET`). Without
/// one the connect answers 400 `Provider google_calendar is not configured`,
/// so the platform hides it. Google is outside the EU: on the EU edition a
/// workspace admin switches it on as well (`weldsuite_outside_eu`).
pub(crate) const GOOGLE_CALENDAR_SYNC_FEATURE: &str = "google-calendar-sync";

fn books_peppol_configured(lookup: &impl Fn(&str) -> Option<String>) -> bool {
    let values = ["PEPPOL_PROVIDER", "PEPPOL_API_KEY"].map(|name| (name, lookup(name)));
    weldsuite_books_domain::peppol::access_point::configured(|wanted| {
        values
            .iter()
            .find(|(name, _)| *name == wanted)
            .and_then(|(_, value)| value.as_deref())
    })
}

/// The same sync with Outlook (Microsoft 365 and Outlook.com) over Microsoft
/// Graph, whose notifications come in on `/webhook/msgraph/:id`. It needs the
/// install's Microsoft app (`MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`).
pub(crate) const MICROSOFT_CALENDAR_SYNC_FEATURE: &str = "microsoft-calendar-sync";

/// `HubSpot`'s companies, contacts and deals in `WeldCRM`, whose changes come
/// in on `/webhook/hubspot`. It needs the install's `HubSpot` app
/// (`HUBSPOT_CLIENT_ID`, `HUBSPOT_CLIENT_SECRET`).
pub(crate) const HUBSPOT_SYNC_FEATURE: &str = "hubspot-sync";

/// Mailboxes connected at Outlook (ADR MAIL-022): with the Microsoft app and
/// `NATS_MAIL_INBOUND_SUBJECT`, the queue their mail is read through.
pub(crate) const OUTLOOK_MAIL_FEATURE: &str = "outlook-mail";

/// Whether the environment holds the OAuth client a sync signs in with
/// ([`GOOGLE_CALENDAR_SYNC_FEATURE`], [`MICROSOFT_CALENDAR_SYNC_FEATURE`],
/// [`HUBSPOT_SYNC_FEATURE`]): both halves, not blank.
fn oauth_client_configured(lookup: &impl Fn(&str) -> Option<String>, prefix: &str) -> bool {
    ["CLIENT_ID", "CLIENT_SECRET"].iter().all(|name| {
        lookup(&format!("{prefix}_{name}")).is_some_and(|value| !value.trim().is_empty())
    })
}

/// WeldCall: recording calls on carrier numbers (phase 4 of
/// `weldsuite-documentation/plans/telephony-didww-livekit.md`). `LiveKit`'s
/// Egress records the call's room into the private bucket, so it needs the
/// call engine (`LIVEKIT_SIP_OUTBOUND_TRUNK_ID` and the `LiveKit` keys), the
/// recorder (`LIVEKIT_EGRESS_ENABLED`) and the private bucket
/// (`S3_BUCKET_PRIVATE`). Without them a call is never marked recorded and
/// the platform hides the number's "Record calls" switch.
pub(crate) const CALL_RECORDING_FEATURE: &str = "call-recording";

/// WeldCall: inbound calls on carrier (DIDWW) numbers (TASK-400). `LiveKit`
/// SIP takes the call into a room and the call worker plays the recorded
/// greetings and reads the keypresses, so it needs the call engine with its
/// inbound trunk and dispatch rule (`LIVEKIT_SIP_INBOUND_TRUNK_ID`,
/// `LIVEKIT_SIP_DISPATCH_RULE_ID`), the worker (`CALL_WORKER_URL`,
/// `CALL_WORKER_SECRET`, and `CALL_SERVER_URL`, where it fetches the
/// greetings) and the private bucket the greetings are kept in
/// (`S3_BUCKET_PRIVATE`). Without them the route editor says inbound calls on
/// carrier numbers are not set up on this server.
pub(crate) const CALL_INBOUND_FEATURE: &str = "call-inbound";

/// WeldCall call transcripts (`POST /api/call-intelligence/calls/:id/transcription`
/// and the transcript a recording starts by itself): a recorded call's
/// recording through the install's transcription model. Unavailable without
/// [`CALL_RECORDING_FEATURE`] or an AI provider; the route answers 503.
pub(crate) const CALL_TRANSCRIPTION_FEATURE: &str = "call-transcription";

/// WeldCall: an AI agent that answers calls on carrier numbers (TASK-445).
/// Needs [`CALL_INBOUND_FEATURE`], an AI provider with speech (Mistral) and
/// the operator's switch (`CALL_VOICE_AGENT_ENABLED=true`): every minute of
/// it is transcribed, answered and spoken by paid models.
pub(crate) const CALL_VOICE_AGENT_FEATURE: &str = "call-voice-agent";

/// Reporting an agent's reply to WeldSuite
/// (`POST /api/weldagent/conversations/:id/messages/:id/report`), which Google
/// Play asks of an app that shows AI replies. Offered on WeldSuite's own
/// install: on a customer's install the replies are the operator's, and
/// nothing there is sent to WeldSuite. The route answers 503 without it.
pub(crate) const AGENT_REPLY_REPORTS_FEATURE: &str = "agent-reply-reports";

/// Whether the environment has everything [`CALL_INBOUND_FEATURE`] needs.
fn call_inbound_configured(lookup: &impl Fn(&str) -> Option<String>) -> bool {
    weldsuite_video_rooms::takes_inbound_calls(lookup)
        && [
            "CALL_WORKER_URL",
            "CALL_WORKER_SECRET",
            "CALL_SERVER_URL",
            "S3_ENDPOINT",
            "S3_BUCKET_PRIVATE",
        ]
        .iter()
        .all(|name| lookup(name).is_some_and(|value| !value.trim().is_empty()))
}

/// WeldHost: buying and renewing domains (ADR HOST-009). A domain is paid
/// through plan billing's Mollie account (`BILLING_PROVIDER=mollie`),
/// registered at Realtime Register (`REALTIME_REGISTER_API_KEY`,
/// `REALTIME_REGISTER_CUSTOMER`) with the platform's contact handle
/// (`REALTIME_REGISTER_CONTACT_ADMIN`), and its zone kept at Hetzner's Cloud
/// DNS (`HETZNER_DNS_API_TOKEN`). Without all of them the checkout and
/// renewal answer 503 and the platform hides them; managing, transferring
/// and external domains stay available.
pub(crate) const DOMAIN_PURCHASE_FEATURE: &str = "domain-purchase";

/// Whether the environment has everything [`DOMAIN_PURCHASE_FEATURE`] needs
/// besides plan billing.
fn domain_purchase_configured(lookup: &impl Fn(&str) -> Option<String>) -> bool {
    [
        "REALTIME_REGISTER_API_KEY",
        "REALTIME_REGISTER_CUSTOMER",
        "REALTIME_REGISTER_CONTACT_ADMIN",
        "HETZNER_DNS_API_TOKEN",
    ]
    .iter()
    .all(|name| lookup(name).is_some_and(|value| !value.trim().is_empty()))
}

/// WeldChat voice and video calls (`/api/chat-calls`) run on the video
/// provider (`LiveKit` on Kubernetes). Without one configured
/// (`weldsuite_video_rooms::configured`: `LIVEKIT_URL` and its key pair, or
/// `RealtimeKit`'s credentials) every call answers 500, so the platform
/// hides calls, as it hides WeldMeet.
pub(crate) const CHAT_CALLS_FEATURE: &str = "chat-calls";

/// WeldMail custom domains (`/api/mail-domains`, MAIL-010 and MAIL-011): the
/// records point at the deployment's own MX (`MAIL_MX_HOST`, Haraka) and, on
/// the EU edition, the MTA mints each domain's DKIM key (`MTA_API_URL`).
/// Unavailable when the deployment has no MX: no domain could receive mail,
/// and the routes answer 503 (`crate::routes::mail_domains`).
pub(crate) const MAIL_DOMAINS_FEATURE: &str = "mail-domains";

/// Free WeldMail addresses (`/api/mail-weldmail`, MAIL-007 and MAIL-012) on
/// the deployment's own domain, `{slug}.<WELDMAIL_DOMAIN>` (`weldmail.eu` on
/// the EU edition). Unavailable without that domain or without an MX:
/// `weldmail.com` and `weldmail.org` are Global's and never used here.
pub(crate) const MAIL_FREE_ADDRESSES_FEATURE: &str = "mail-free-addresses";

/// DMARC aggregate reports for custom mail domains (ADR MAIL-015): the
/// summaries under Settings › Apps › WeldMail › Domains. Unavailable without
/// custom domains or without a report address (`MAIL_DMARC_REPORTS_ADDRESS`):
/// nothing would receive the reports.
pub(crate) const MAIL_DMARC_REPORTS_FEATURE: &str = "mail-dmarc-reports";

/// Buying credits (`POST /api/credits/checkout`): a Mollie payment on the
/// Kubernetes editions (`weldsuite_core_platform::topup`, ADR OPS-012), a
/// Stripe Checkout on Global. Unavailable without `MOLLIE_API_KEY` (and an
/// address Mollie reports payments to): the checkout then answers as the
/// workers do without billing-worker.
pub(crate) const CREDIT_TOP_UP_FEATURE: &str = "credit-top-up";

/// Plans, seats, payment methods and invoices (`/api/billing`): Mollie on the
/// Kubernetes editions when `BILLING_PROVIDER=mollie` (`weldsuite_core_billing`,
/// ADR BILL-014), Stripe on Global. Unavailable otherwise: a self-hosted
/// install's seats and modules come from its licence.
pub(crate) const BILLING_FEATURE: &str = "billing";

/// WeldReach's inbox subscription: billing-worker's (Stripe) on Global. Here
/// a workspace connects the mailboxes it already has, at no extra charge, so
/// there is nothing to bill or to show.
pub(crate) const REACH_BILLING_FEATURE: &str = "reach-billing";

/// WeldAgent's sandbox, computer use and web browsing (the `computer:use` and
/// `browser:use` toggles of the builder): Claude Managed Agents run them on
/// Global; the Kubernetes editions run them on the install's own sandbox pods
/// and `SearXNG` (`weldsuite_sandbox`, ADR AI-012 phase 5). Unavailable without
/// one (`SANDBOX_ENABLED`, the chart's `sandbox.enabled`).
pub(crate) const AGENT_SANDBOX_FEATURE: &str = "agent-sandbox";

/// WeldPanel's analytics (insights, funnels, retention, flows, reports,
/// dashboards, cohorts, lexicon, users, recordings, heatmaps, frustration):
/// Global queries Basin; the Kubernetes editions query their own Iceberg
/// tables in the panel bucket with DataFusion (ADR EVT-019,
/// `crate::panel_sql`). Unavailable without that bucket (`S3_BUCKET_PANEL`,
/// the chart's `config.panel.bucket`): nothing writes the tables and reports
/// answer 503, so the platform keeps to projects and the install
/// instructions, and redirects the rest to them.
pub(crate) const PANEL_ANALYTICS_FEATURE: &str = "panel-analytics";

/// WeldBooks: filing the BTW-aangifte and the Opgaaf ICP through Digipoort
/// (`POST /api/vat-returns/:id/file`, `/api/icp-declarations/:id/file` and
/// their status checks), signed and sent with the install's `PKIoverheid`
/// certificate (`weldsuite_digipoort`). Unavailable without one
/// (`DIGIPOORT_MODE` unset or `simulated`): the routes then answer the
/// worker's simulated submission, so the platform hides filing and the
/// return is filed by hand and marked as filed. Unavailable too without
/// WeldSuite's software relation number (`NL_SOFTWARE_RELATION_NUMBER`),
/// which the Belastingdienst requires in every message.
pub(crate) const VAT_DIGIPOORT_FEATURE: &str = "vat-digipoort";

/// WeldBooks: depositing the jaarrekening with the `KvK` through Digipoort
/// (`POST /api/annual-reports/:id/file`), on the same connection as
/// [`VAT_DIGIPOORT_FEATURE`]. Without it the XBRL is downloaded and
/// deposited elsewhere, then marked as filed.
pub(crate) const KVK_DIGIPOORT_FEATURE: &str = "kvk-digipoort";

/// WeldBooks' public document link (ADR BOOKS-014): the "view, pay and
/// accept online" link in an invoice, credit note or quote e-mail, which
/// opens the pay portal. Unavailable without the portal's address
/// (`PAY_PORTAL_PUBLIC_URL`, which the chart sets only while
/// `payPortal.enabled`): a link would lead nowhere, so the platform leaves it
/// out of the send dialog and reminders go out with the PDF alone.
pub(crate) const BOOKS_PUBLIC_LINK_FEATURE: &str = "books-public-link";

/// The public settings `PUBLIC_ENV` may carry into `/config.json`'s `env`,
/// by the platform's name for them. Never add a secret: anyone can read the
/// document.
pub(crate) const PUBLIC_ENV_KEYS: &[&str] = &[
    // Mapbox's public access token (`pk.…`): maps and address search.
    "VITE_MAPBOX_ACCESS_TOKEN",
    // The public API's origin, shown with API keys and to WeldApps.
    "VITE_EXTERNAL_API_URL",
    // WeldApps: the dedicated bundle origin, and whether community apps get
    // one origin each.
    "VITE_USER_APP_BUNDLE_ORIGIN",
    "VITE_USER_APP_ISOLATE_COMMUNITY_APPS",
    // Public pages the platform links to.
    "VITE_BOOKING_PORTAL_URL",
    "VITE_MEETING_PORTAL_URL",
    // WeldPanel, the platform's own product analytics: the project it
    // reports to (its public token, `wpk_…`) and that project's collector,
    // when it is not this install. Without a token the platform sends nothing.
    "VITE_WELDPANEL_TOKEN",
    "VITE_WELDPANEL_HOST",
];

/// The edition and the public settings, read at start.
#[derive(Debug, Clone, PartialEq, Eq)]
#[allow(
    clippy::struct_excessive_bools,
    reason = "one flag per service the deployment may have, each an edition feature"
)]
pub(crate) struct EditionConfig {
    pub(crate) edition: Edition,
    /// Name → value, only names in [`PUBLIC_ENV_KEYS`].
    pub(crate) public_env: BTreeMap<String, String>,
    /// The video client the frontends join rooms with.
    pub(crate) video: ClientSettings,
    /// The chosen video provider has its credentials
    /// (`weldsuite_video_rooms::configured`); without them WeldMeet is hidden.
    pub(crate) video_configured: bool,
    /// WeldVPN's control server is configured (`WELDVPN_*`); without it
    /// [`VPN_MODULE`] isn't offered.
    pub(crate) vpn_configured: bool,
    /// A collab-rooms service is configured (`COLLAB_ROOMS_URLS`).
    pub(crate) live_editing: bool,
    /// What the deployment offers of WeldMail's addresses.
    pub(crate) mail: MailOffer,
    /// `/config.json`'s `ai` block (`weldsuite_ai::AiConfig::describe`), set
    /// by `Config` from `AI_*`; `None` is AI off: [`AI_FEATURES`] are
    /// unavailable and [`AI_MODULE`] isn't offered.
    pub(crate) ai: Option<Value>,
    /// Phone numbers can be bought at DIDWW (`DIDWW_*`):
    /// [`PHONE_NUMBER_PURCHASE_FEATURE`].
    pub(crate) phone_numbers: bool,
    /// Google Calendar's OAuth client is set (`GOOGLE_CALENDAR_CLIENT_*`):
    /// [`GOOGLE_CALENDAR_SYNC_FEATURE`].
    pub(crate) google_calendar_sync: bool,
    /// The install has a Peppol access point ([`BOOKS_PEPPOL_FEATURE`]).
    pub(crate) books_peppol: bool,
    /// The Microsoft app is set (`MICROSOFT_CLIENT_*`):
    /// [`MICROSOFT_CALENDAR_SYNC_FEATURE`].
    pub(crate) microsoft_calendar_sync: bool,
    /// The `HubSpot` app is set (`HUBSPOT_CLIENT_*`): [`HUBSPOT_SYNC_FEATURE`].
    pub(crate) hubspot_sync: bool,
    /// Mailboxes can be connected at Outlook: [`OUTLOOK_MAIL_FEATURE`].
    pub(crate) outlook_mail: bool,
    /// Calls on carrier numbers can be recorded: [`CALL_RECORDING_FEATURE`].
    pub(crate) call_recording: bool,
    /// Carrier numbers take inbound calls: [`CALL_INBOUND_FEATURE`].
    pub(crate) call_inbound: bool,
    /// AI agents may answer calls: [`CALL_VOICE_AGENT_FEATURE`]. The switch;
    /// `Config` turns it off again when the AI provider has no speech.
    pub(crate) call_voice_agent: bool,
    /// Credits can be bought through Mollie: [`CREDIT_TOP_UP_FEATURE`].
    pub(crate) credit_top_up: bool,
    /// Plans are billed through Mollie (`BILLING_PROVIDER=mollie`):
    /// [`BILLING_FEATURE`], and `/config.json`'s `billingProvider`.
    pub(crate) plan_billing: bool,
    /// WeldAgent has a sandbox (`SANDBOX_ENABLED`, set by `Config`):
    /// [`AGENT_SANDBOX_FEATURE`].
    pub(crate) sandbox: bool,
    /// WeldPanel has its store (`S3_BUCKET_PANEL`): [`PANEL_ANALYTICS_FEATURE`].
    pub(crate) panel_analytics: bool,
    /// The identity provider manages SSO connections (WeldID, set by
    /// `Config` from `IDENTITY_PROVIDER`): [`SSO_CONNECTIONS_FEATURE`].
    pub(crate) sso_connections: bool,
    /// A Digipoort connection with a usable certificate (`DIGIPOORT_*`):
    /// [`VAT_DIGIPOORT_FEATURE`] and [`KVK_DIGIPOORT_FEATURE`].
    pub(crate) digipoort: bool,
    /// WeldSuite's software relation number is set
    /// (`NL_SOFTWARE_RELATION_NUMBER`), which [`VAT_DIGIPOORT_FEATURE`]
    /// needs besides the connection.
    pub(crate) software_relation_number: bool,
    /// The pay portal's address is set (`PAY_PORTAL_PUBLIC_URL`):
    /// [`BOOKS_PUBLIC_LINK_FEATURE`].
    pub(crate) books_public_link: bool,
    /// Domains can be bought and renewed: [`DOMAIN_PURCHASE_FEATURE`].
    pub(crate) domain_purchase: bool,
    /// App code → the oldest native app version that still works with this
    /// server (`MOBILE_MIN_VERSIONS`), `/config.json`'s `mobile.minVersions`.
    pub(crate) mobile_min_versions: BTreeMap<String, String>,
}

/// WeldMail's address features this deployment can serve.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct MailOffer {
    /// Custom domains have an adapter (`MAIL_MX_HOST`, and the MTA's API when
    /// set): [`MAIL_DOMAINS_FEATURE`].
    pub(crate) custom_domains: bool,
    /// Free addresses have a domain of this deployment's own
    /// (`WELDMAIL_DOMAIN`) and an MX: [`MAIL_FREE_ADDRESSES_FEATURE`].
    pub(crate) free_addresses: bool,
    /// DMARC reports have custom domains and a report address
    /// (`MAIL_DMARC_REPORTS_ADDRESS`): [`MAIL_DMARC_REPORTS_FEATURE`].
    pub(crate) dmarc_reports: bool,
}

impl MailOffer {
    /// From the environment. A `WELDMAIL_DOMAIN` of Global's is a problem:
    /// the deployment never hands out `weldmail.com` or `weldmail.org`.
    fn from_lookup(lookup: &impl Fn(&str) -> Option<String>, problems: &mut Vec<String>) -> Self {
        let custom_domains = crate::routes::mail_domains::offered(lookup);
        let free_domain = lookup("WELDMAIL_DOMAIN").filter(|apex| !apex.trim().is_empty());
        if let Some(apex) = &free_domain
            && !weldsuite_mail::is_free_apex(apex)
        {
            problems.push(format!(
                "WELDMAIL_DOMAIN: {} can't carry free addresses here (weldmail.com and weldmail.org are Global's; the EU edition uses weldmail.eu)",
                apex.trim()
            ));
        }
        Self {
            custom_domains,
            free_addresses: custom_domains
                && free_domain.is_some_and(|apex| weldsuite_mail::is_free_apex(&apex)),
            dmarc_reports: custom_domains
                && crate::routes::mail_domains::dmarc_reports_address(lookup).is_some(),
        }
    }
}

impl Default for EditionConfig {
    fn default() -> Self {
        Self {
            edition: Edition::SelfHosted,
            public_env: BTreeMap::new(),
            video: ClientSettings::default(),
            video_configured: false,
            vpn_configured: false,
            live_editing: false,
            mail: MailOffer::default(),
            ai: None,
            phone_numbers: false,
            google_calendar_sync: false,
            books_peppol: false,
            microsoft_calendar_sync: false,
            hubspot_sync: false,
            outlook_mail: false,
            call_recording: false,
            call_inbound: false,
            call_voice_agent: false,
            credit_top_up: false,
            plan_billing: false,
            sandbox: false,
            panel_analytics: false,
            sso_connections: false,
            digipoort: false,
            software_relation_number: false,
            books_public_link: false,
            domain_purchase: false,
            mobile_min_versions: BTreeMap::new(),
        }
    }
}

/// The module that needs a video service: hidden from `/config.json`'s
/// `modules` when none is configured.
pub(crate) const VIDEO_MODULE: &str = "meet";

/// WeldVPN: neither served nor offered without its control server.
pub(crate) const VPN_MODULE: &str = "vpn";

impl EditionConfig {
    /// `EDITION`, `PUBLIC_ENV` (a JSON object of strings, as the chart
    /// writes `config.publicEnv`) and `MOBILE_MIN_VERSIONS` (likewise, from
    /// `config.mobile.minVersions`). A name outside [`PUBLIC_ENV_KEYS`] is a
    /// problem, so a secret put there by mistake stops the start instead of
    /// being published.
    pub(crate) fn from_lookup(
        lookup: &impl Fn(&str) -> Option<String>,
        problems: &mut Vec<String>,
    ) -> Self {
        let edition = match lookup("EDITION").as_deref() {
            None | Some("self-hosted") => Edition::SelfHosted,
            Some("eu") => Edition::Eu,
            Some(_) => {
                problems.push("EDITION must be eu or self-hosted".to_owned());
                Edition::SelfHosted
            }
        };
        let public_env = lookup("PUBLIC_ENV")
            .map(|raw| public_env(&raw, problems))
            .unwrap_or_default();
        let mail = MailOffer::from_lookup(lookup, problems);
        let credit_top_up = match weldsuite_core_platform::TopUpSettings::from_lookup(lookup) {
            Ok(settings) => settings.is_some(),
            Err(problem) => {
                problems.push(problem);
                false
            }
        };
        let plan_billing = match weldsuite_core_billing::BillingSettings::from_lookup(lookup) {
            Ok(settings) => settings.is_some(),
            Err(problem) => {
                problems.push(problem);
                false
            }
        };
        if let Err(problem) = crate::billing::PhoneCheckSettings::from_lookup(lookup) {
            problems.push(problem.to_owned());
        }
        let vpn_configured = match weldsuite_vpn_control::Settings::from_lookup(lookup) {
            Ok(settings) => settings.is_some(),
            Err(problem) => {
                problems.push(problem);
                false
            }
        };
        let digipoort = digipoort_offered(lookup, problems);
        let mobile_min_versions = lookup("MOBILE_MIN_VERSIONS")
            .filter(|raw| !raw.trim().is_empty())
            .map(|raw| mobile_min_versions(&raw, problems))
            .unwrap_or_default();
        Self {
            credit_top_up,
            plan_billing,
            domain_purchase: plan_billing && domain_purchase_configured(lookup),
            digipoort,
            software_relation_number: weldsuite_digipoort::software_relation_number(
                lookup("NL_SOFTWARE_RELATION_NUMBER").as_deref(),
            )
            .is_some(),
            books_public_link: lookup("PAY_PORTAL_PUBLIC_URL")
                .is_some_and(|url| is_web_origin(url.trim())),
            phone_numbers: weldsuite_didww::Settings::from_lookup(lookup).is_some(),
            books_peppol: books_peppol_configured(lookup),
            google_calendar_sync: oauth_client_configured(lookup, "GOOGLE_CALENDAR"),
            microsoft_calendar_sync: oauth_client_configured(lookup, "MICROSOFT"),
            hubspot_sync: oauth_client_configured(lookup, "HUBSPOT"),
            outlook_mail: oauth_client_configured(lookup, "MICROSOFT")
                && lookup("NATS_MAIL_INBOUND_SUBJECT").is_some_and(|v| !v.trim().is_empty()),
            call_recording: weldsuite_video_rooms::records_calls(lookup)
                && ["S3_ENDPOINT", "S3_BUCKET_PRIVATE"]
                    .iter()
                    .all(|name| lookup(name).is_some_and(|value| !value.trim().is_empty())),
            call_inbound: call_inbound_configured(lookup),
            call_voice_agent: weldsuite_call::voice_agent_enabled(lookup),
            edition,
            public_env,
            mobile_min_versions,
            video: weldsuite_video_rooms::client_settings(lookup),
            video_configured: weldsuite_video_rooms::configured(lookup),
            vpn_configured,
            live_editing: lookup("COLLAB_ROOMS_URLS")
                .is_some_and(|urls| urls.split(',').any(|url| !url.trim().is_empty())),
            mail,
            // The store's own settings are checked with the rest of the
            // panel store (`crate::panel_store`); its bucket decides.
            panel_analytics: lookup("S3_BUCKET_PANEL")
                .is_some_and(|bucket| !bucket.trim().is_empty()),
            // `Config` reads `AI_*` once, with its problems, and sets it.
            ai: None,
            // `Config` reads `SANDBOX_*` likewise.
            sandbox: false,
            // And `IDENTITY_PROVIDER`.
            sso_connections: false,
        }
    }

    /// Adds `edition`, `unavailableFeatures` and, when set, `env` and
    /// `mobile` to the `/config.json` body.
    pub(crate) fn describe(&self, body: &mut Value) {
        body["edition"] = json!(self.edition.as_str());
        body["unavailableFeatures"] = json!(self.unavailable_features());
        if !self.public_env.is_empty() {
            body["env"] = json!(self.public_env);
        }
        body["videoProvider"] = json!(self.video.provider.as_str());
        if let Some(url) = &self.video.url {
            body["videoUrl"] = json!(url);
        }
        if let Some(ai) = &self.ai {
            body["ai"] = ai.clone();
        }
        if self.plan_billing {
            // The platform's switch for Mollie's flows (payment methods by
            // hosted checkout, the checkout return page); absent on Global.
            body["billingProvider"] = json!("mollie");
        }
        if !self.mobile_min_versions.is_empty() {
            // The native apps' forced-update gate (`isBelowMinimumVersion` in
            // their `ServerAssessment`); `apps/mobile-shared/openapi/core.yaml`,
            // `RuntimeMobile`.
            body["mobile"] = json!({ "minVersions": self.mobile_min_versions });
        }
    }
}

impl EditionConfig {
    /// [`UNAVAILABLE_FEATURES`], and calls, the AI features, custom mail
    /// domains, the sandbox, WeldPanel's analytics and live editing when
    /// they aren't configured.
    pub(crate) fn unavailable_features(&self) -> Vec<&'static str> {
        let mut features = Vec::with_capacity(UNAVAILABLE_FEATURES.len() + 20);
        if !self.sso_connections {
            features.push(SSO_CONNECTIONS_FEATURE);
        }
        features.extend_from_slice(UNAVAILABLE_FEATURES);
        if !self.video_configured {
            features.push(CHAT_CALLS_FEATURE);
        }
        if self.ai.is_none() {
            features.extend_from_slice(AI_FEATURES);
        }
        if !self.mail.custom_domains {
            features.push(MAIL_DOMAINS_FEATURE);
        }
        if !self.mail.free_addresses {
            features.push(MAIL_FREE_ADDRESSES_FEATURE);
        }
        if !self.mail.dmarc_reports {
            features.push(MAIL_DMARC_REPORTS_FEATURE);
        }
        if !self.credit_top_up {
            features.push(CREDIT_TOP_UP_FEATURE);
        }
        if !self.plan_billing {
            features.push(BILLING_FEATURE);
        }
        features.push(REACH_BILLING_FEATURE);
        if !self.sandbox {
            features.push(AGENT_SANDBOX_FEATURE);
        }
        if !self.panel_analytics {
            features.push(PANEL_ANALYTICS_FEATURE);
        }
        if !(self.digipoort && self.software_relation_number) {
            features.push(VAT_DIGIPOORT_FEATURE);
        }
        if !self.digipoort {
            features.push(KVK_DIGIPOORT_FEATURE);
        }
        if self.edition != Edition::Eu {
            features.push(OUTSIDE_EU_SERVICES_FEATURE);
        }
        if self.edition == Edition::Eu {
            features.push(WELDPASS_SYNC_FEATURE);
        }
        if !self.phone_numbers {
            features.push(PHONE_NUMBER_PURCHASE_FEATURE);
        }
        if !self.call_recording {
            features.push(CALL_RECORDING_FEATURE);
        }
        if !self.call_inbound {
            features.push(CALL_INBOUND_FEATURE);
        }
        if !(self.call_voice_agent && self.call_inbound && self.ai.is_some()) {
            features.push(CALL_VOICE_AGENT_FEATURE);
        }
        if !self.call_recording || self.ai.is_none() {
            features.push(CALL_TRANSCRIPTION_FEATURE);
        }
        if self.edition != Edition::Eu || self.ai.is_none() {
            features.push(AGENT_REPLY_REPORTS_FEATURE);
        }
        if !self.domain_purchase {
            features.push(DOMAIN_PURCHASE_FEATURE);
        }
        if !self.books_public_link {
            features.push(BOOKS_PUBLIC_LINK_FEATURE);
        }
        if !self.books_peppol {
            features.push(BOOKS_PEPPOL_FEATURE);
        }
        if !self.google_calendar_sync {
            features.push(GOOGLE_CALENDAR_SYNC_FEATURE);
        }
        if !self.microsoft_calendar_sync {
            features.push(MICROSOFT_CALENDAR_SYNC_FEATURE);
        }
        if !self.hubspot_sync {
            features.push(HUBSPOT_SYNC_FEATURE);
        }
        if !self.outlook_mail {
            features.push(OUTLOOK_MAIL_FEATURE);
        }
        if !self.live_editing {
            features.push(COLLAB_ROOMS_FEATURE);
        }
        features
    }

    /// Whether `/config.json` offers `module`: WeldMeet only with a video
    /// service ([`VIDEO_MODULE`]), WeldAgent only with an AI provider
    /// ([`AI_MODULE`]); their routes stay mounted either way. WeldVPN only
    /// with its control server ([`VPN_MODULE`]).
    pub(crate) fn offers(&self, module: &str) -> bool {
        (module != VIDEO_MODULE || self.video_configured)
            && (module != AI_MODULE || self.ai.is_some())
            && (module != VPN_MODULE || self.vpn_configured)
    }
}

/// Whether `url` can head the links WeldBooks e-mails: an `http(s)://`
/// address with a host.
fn is_web_origin(url: &str) -> bool {
    ["https://", "http://"].iter().any(|scheme| {
        url.strip_prefix(scheme)
            .is_some_and(|host| !host.trim_matches('/').is_empty())
    })
}

/// Whether the environment configures Digipoort with a certificate and key
/// that load. `DIGIPOORT_MODE` set with the rest missing or unreadable is a
/// problem: an operator who turned filing on wants to hear it at start.
fn digipoort_offered(lookup: &impl Fn(&str) -> Option<String>, problems: &mut Vec<String>) -> bool {
    match weldsuite_digipoort::DigipoortConfig::from_env(lookup) {
        Ok(None) => false,
        Ok(Some(config)) => match weldsuite_digipoort::signature::Signer::from_pem(
            &config.certificate_pem,
            &config.private_key_pem,
        ) {
            Ok(_) => true,
            Err(error) => {
                problems.push(format!("DIGIPOORT_CERT / DIGIPOORT_KEY: {error}"));
                false
            }
        },
        Err(error) => {
            problems.push(error.0);
            false
        }
    }
}

fn public_env(raw: &str, problems: &mut Vec<String>) -> BTreeMap<String, String> {
    let Ok(Value::Object(entries)) = serde_json::from_str::<Value>(raw) else {
        problems.push("PUBLIC_ENV must be a JSON object of strings".to_owned());
        return BTreeMap::new();
    };
    let mut out = BTreeMap::new();
    for (name, value) in entries {
        if !PUBLIC_ENV_KEYS.contains(&name.as_str()) {
            problems.push(format!(
                "PUBLIC_ENV: {name} is not a public setting /config.json may carry (one of {})",
                PUBLIC_ENV_KEYS.join(", ")
            ));
            continue;
        }
        match value {
            Value::String(text) if text.trim().is_empty() => {}
            Value::String(text) => {
                out.insert(name, text);
            }
            _ => problems.push(format!("PUBLIC_ENV: {name} must be a string")),
        }
    }
    out
}

/// `MOBILE_MIN_VERSIONS`: a JSON object from app code to the oldest app
/// version that still works with this server, `{"weldpass": "2.0.0"}`. A code
/// outside the permission catalog's apps is a problem, as a typo would gate
/// nothing; so is a version that isn't a plain `MAJOR.MINOR.PATCH`
/// ([`is_release_version`]).
fn mobile_min_versions(raw: &str, problems: &mut Vec<String>) -> BTreeMap<String, String> {
    let Ok(Value::Object(entries)) = serde_json::from_str::<Value>(raw) else {
        problems.push(
            "MOBILE_MIN_VERSIONS must be a JSON object from app code to version, like {\"weldpass\":\"2.0.0\"}"
                .to_owned(),
        );
        return BTreeMap::new();
    };
    let catalog = weldsuite_catalogs::permissions();
    let mut out = BTreeMap::new();
    for (code, value) in entries {
        if !catalog.apps.iter().any(|app| app.code == code) {
            let hint = catalog
                .app_code_aliases
                .get(&code)
                .map(|canonical| format!(" (did you mean {canonical}?)"))
                .unwrap_or_default();
            problems.push(format!(
                "MOBILE_MIN_VERSIONS: {code} is not an app code{hint}"
            ));
            continue;
        }
        match value {
            Value::String(version) if is_release_version(version.trim()) => {
                out.insert(code, version.trim().to_owned());
            }
            other => problems.push(format!(
                "MOBILE_MIN_VERSIONS: {code} must be a version like \"2.0.0\", not {other}"
            )),
        }
    }
    out
}

/// A semver release version, `MAJOR.MINOR.PATCH`: three numbers without
/// leading zeros, small enough for the apps' `Int`. No pre-release or build
/// suffix, which the apps would drop: `2.0.0-beta` would gate as `2.0.0`.
fn is_release_version(version: &str) -> bool {
    let parts: Vec<&str> = version.split('.').collect();
    parts.len() == 3
        && parts.iter().all(|part| {
            part.bytes().all(|byte| byte.is_ascii_digit())
                && (*part == "0" || !part.starts_with('0'))
                && part.parse::<i32>().is_ok()
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(vars: &[(&str, &str)]) -> (EditionConfig, Vec<String>) {
        let mut problems = Vec::new();
        let lookup = |name: &str| {
            vars.iter()
                .find(|(key, _)| *key == name)
                .map(|(_, value)| (*value).to_owned())
        };
        let config = EditionConfig::from_lookup(&lookup, &mut problems);
        (config, problems)
    }

    #[test]
    fn defaults_to_self_hosted_without_public_settings() {
        let (config, problems) = read(&[]);
        assert!(problems.is_empty(), "{problems:?}");
        assert_eq!(config, EditionConfig::default());
        let mut body = json!({});
        config.describe(&mut body);
        assert_eq!(body["edition"], "self-hosted");
        assert!(body.get("env").is_none());
        assert_eq!(body["videoProvider"], "realtimekit");
        assert!(body.get("videoUrl").is_none());
        assert_eq!(
            body["unavailableFeatures"]
                .as_array()
                .map(Vec::len)
                .unwrap_or_default(),
            UNAVAILABLE_FEATURES.len() + AI_FEATURES.len() + 27
        );
        // Self-hosted: the operator decides about services outside the EU.
        assert!(
            body["unavailableFeatures"]
                .as_array()
                .is_some_and(|f| f.contains(&json!(OUTSIDE_EU_SERVICES_FEATURE)))
        );
        assert_eq!(
            body["unavailableFeatures"]
                .as_array()
                .and_then(|f| f.last()),
            Some(&json!(COLLAB_ROOMS_FEATURE))
        );
        assert!(body.get("ai").is_none(), "no AI provider");
    }

    /// The AI features and WeldAgent follow the install's AI provider; what
    /// AI can't serve on Kubernetes stays listed either way.
    #[test]
    fn offers_the_ai_features_with_an_ai_provider() {
        let (off, _) = read(&[]);
        let lacks = off.unavailable_features();
        for feature in AI_FEATURES {
            assert!(lacks.contains(feature), "{feature}");
        }
        assert!(!off.offers(AI_MODULE));

        let block = json!({
            "defaultProvider": "mistral",
            "providers": [{ "id": "mistral", "region": "eu", "keySources": ["weldsuite"] }],
        });
        let on = EditionConfig {
            ai: Some(block.clone()),
            ..off
        };
        let lacks = on.unavailable_features();
        for feature in AI_FEATURES {
            assert!(!lacks.contains(feature), "{feature}");
        }
        for still in [
            "meet-transcription",
            "meet-recordings",
            "agent-sandbox",
            // Nothing records a call here: nothing to transcribe.
            CALL_TRANSCRIPTION_FEATURE,
        ] {
            assert!(lacks.contains(&still), "{still}");
        }
        assert!(on.offers(AI_MODULE));
        assert!(on.offers("crm"));
        let mut body = json!({});
        on.describe(&mut body);
        assert_eq!(body["ai"], block);
    }

    /// WeldAgent's sandbox, computer use and browsing follow the install's
    /// sandbox (`SANDBOX_ENABLED`), whatever the AI provider.
    /// SSO connections follow the identity provider: only WeldID manages
    /// them (ADR SEC-019); Zitadel and no provider keep the page hidden.
    #[test]
    fn offers_sso_connections_only_with_weldid() {
        let (off, _) = read(&[]);
        let lacks = off.unavailable_features();
        assert_eq!(lacks.first(), Some(&SSO_CONNECTIONS_FEATURE));
        let on = EditionConfig {
            sso_connections: true,
            ..off
        };
        assert!(!on.unavailable_features().contains(&SSO_CONNECTIONS_FEATURE));
        assert!(!UNAVAILABLE_FEATURES.contains(&SSO_CONNECTIONS_FEATURE));
    }

    /// Filing through Digipoort follows the install's `PKIoverheid`
    /// connection; turning it on half-way is a problem at start.
    #[test]
    fn offers_digipoort_filing_with_a_connection() {
        let (off, problems) = read(&[("DIGIPOORT_MODE", "simulated")]);
        assert!(problems.is_empty(), "{problems:?}");
        let lacks = off.unavailable_features();
        assert!(lacks.contains(&VAT_DIGIPOORT_FEATURE));
        assert!(lacks.contains(&KVK_DIGIPOORT_FEATURE));
        assert!(!UNAVAILABLE_FEATURES.contains(&VAT_DIGIPOORT_FEATURE));
        // The KvK takes a deposit without the software relation number, the
        // Belastingdienst takes nothing without it.
        let connected = EditionConfig {
            digipoort: true,
            ..off
        };
        let lacks = connected.unavailable_features();
        assert!(lacks.contains(&VAT_DIGIPOORT_FEATURE));
        assert!(!lacks.contains(&KVK_DIGIPOORT_FEATURE));
        let (numbered, _) = read(&[("NL_SOFTWARE_RELATION_NUMBER", "SWO12345")]);
        assert!(numbered.software_relation_number);
        let on = EditionConfig {
            digipoort: true,
            ..numbered
        };
        let lacks = on.unavailable_features();
        assert!(!lacks.contains(&VAT_DIGIPOORT_FEATURE));
        assert!(!lacks.contains(&KVK_DIGIPOORT_FEATURE));

        let (half, problems) = read(&[
            ("DIGIPOORT_MODE", "production"),
            ("DIGIPOORT_AANLEVER_URL", "https://example.test/aanleveren"),
        ]);
        assert!(!half.digipoort);
        assert_eq!(problems.len(), 1, "{problems:?}");
        assert!(problems[0].contains("DIGIPOORT_CERT"), "{problems:?}");
        let (unreadable, problems) = read(&[
            ("DIGIPOORT_MODE", "preprod"),
            ("DIGIPOORT_AANLEVER_URL", "https://example.test/aanleveren"),
            ("DIGIPOORT_STATUS_URL", "https://example.test/status"),
            ("DIGIPOORT_CERT", "not a certificate"),
            ("DIGIPOORT_KEY", "not a key"),
        ]);
        assert!(!unreadable.digipoort);
        assert!(
            problems[0].starts_with("DIGIPOORT_CERT / DIGIPOORT_KEY"),
            "{problems:?}"
        );
    }

    #[test]
    fn offers_the_agent_sandbox_with_a_sandbox() {
        let (off, _) = read(&[]);
        assert!(off.unavailable_features().contains(&AGENT_SANDBOX_FEATURE));
        let on = EditionConfig {
            sandbox: true,
            ..off
        };
        assert!(!on.unavailable_features().contains(&AGENT_SANDBOX_FEATURE));
        assert!(!UNAVAILABLE_FEATURES.contains(&AGENT_SANDBOX_FEATURE));
    }

    /// WeldPass pushes no secrets to Cloudflare or Vercel on the EU edition;
    /// a self-hosted install keeps the sync.
    #[test]
    fn turns_weldpass_sync_off_on_the_eu_edition() {
        let (eu, _) = read(&[("EDITION", "eu")]);
        assert!(eu.unavailable_features().contains(&WELDPASS_SYNC_FEATURE));
        let (own, _) = read(&[("EDITION", "self-hosted")]);
        assert!(!own.unavailable_features().contains(&WELDPASS_SYNC_FEATURE));
        assert!(!UNAVAILABLE_FEATURES.contains(&WELDPASS_SYNC_FEATURE));
        assert!(sync_off(Some("eu")));
        assert!(!sync_off(Some("self-hosted")));
        assert!(!sync_off(None));
    }

    /// WeldPanel's analytics run on the install's own store (ADR EVT-019):
    /// offered once the panel bucket is set, whatever the edition.
    #[test]
    fn offers_panel_analytics_with_the_panel_bucket() {
        let (off, _) = read(&[("EDITION", "eu")]);
        assert!(
            off.unavailable_features()
                .contains(&PANEL_ANALYTICS_FEATURE)
        );
        let (blank, _) = read(&[("EDITION", "eu"), ("S3_BUCKET_PANEL", " ")]);
        assert!(!blank.panel_analytics);
        let (on, problems) = read(&[("EDITION", "eu"), ("S3_BUCKET_PANEL", "weldsuite-panel")]);
        assert!(problems.is_empty(), "{problems:?}");
        assert!(on.panel_analytics);
        assert!(!on.unavailable_features().contains(&PANEL_ANALYTICS_FEATURE));
        assert!(!UNAVAILABLE_FEATURES.contains(&PANEL_ANALYTICS_FEATURE));
    }

    /// Without the pay portal's address an e-mailed link would lead nowhere
    /// (the chart leaves `PAY_PORTAL_PUBLIC_URL` out while the portal is off),
    /// so the platform must not offer it.
    #[test]
    fn offers_the_public_document_link_with_the_pay_portal_address() {
        let (off, _) = read(&[("EDITION", "eu")]);
        assert!(!off.books_public_link);
        assert!(
            off.unavailable_features()
                .contains(&BOOKS_PUBLIC_LINK_FEATURE)
        );
        for unusable in [" ", "pay.weldsuite.eu", "https://", "https:///"] {
            let (config, _) = read(&[("PAY_PORTAL_PUBLIC_URL", unusable)]);
            assert!(!config.books_public_link, "{unusable:?}");
        }
        let (on, problems) = read(&[
            ("EDITION", "eu"),
            ("PAY_PORTAL_PUBLIC_URL", "https://pay.weldsuite.eu"),
        ]);
        assert!(problems.is_empty(), "{problems:?}");
        assert!(on.books_public_link);
        assert!(
            !on.unavailable_features()
                .contains(&BOOKS_PUBLIC_LINK_FEATURE)
        );
        assert!(!UNAVAILABLE_FEATURES.contains(&BOOKS_PUBLIC_LINK_FEATURE));
    }

    #[test]
    fn offers_live_editing_with_a_collab_rooms_service() {
        let (config, problems) = read(&[(
            "COLLAB_ROOMS_URLS",
            "http://collab-rooms-0.collab-rooms:8080, http://collab-rooms-1.collab-rooms:8080",
        )]);
        assert!(problems.is_empty(), "{problems:?}");
        assert!(config.live_editing);
        let mut body = json!({});
        config.describe(&mut body);
        let mut lacks = vec![SSO_CONNECTIONS_FEATURE];
        lacks.extend_from_slice(UNAVAILABLE_FEATURES);
        lacks.push(CHAT_CALLS_FEATURE);
        lacks.extend_from_slice(AI_FEATURES);
        lacks.extend([
            MAIL_DOMAINS_FEATURE,
            MAIL_FREE_ADDRESSES_FEATURE,
            MAIL_DMARC_REPORTS_FEATURE,
            CREDIT_TOP_UP_FEATURE,
            BILLING_FEATURE,
            REACH_BILLING_FEATURE,
            AGENT_SANDBOX_FEATURE,
            PANEL_ANALYTICS_FEATURE,
            VAT_DIGIPOORT_FEATURE,
            KVK_DIGIPOORT_FEATURE,
            // Self-hosted: the operator decides about services outside the EU.
            OUTSIDE_EU_SERVICES_FEATURE,
            // No DIDWW account configured.
            PHONE_NUMBER_PURCHASE_FEATURE,
            // No call recorder, so nothing to transcribe either; and no call
            // engine or worker for inbound calls.
            CALL_RECORDING_FEATURE,
            CALL_INBOUND_FEATURE,
            CALL_VOICE_AGENT_FEATURE,
            CALL_TRANSCRIPTION_FEATURE,
            // Not WeldSuite's own install.
            AGENT_REPLY_REPORTS_FEATURE,
            // No plan billing, registrar or DNS host.
            DOMAIN_PURCHASE_FEATURE,
            // No pay portal address.
            BOOKS_PUBLIC_LINK_FEATURE,
            // No Peppol access point.
            BOOKS_PEPPOL_FEATURE,
            // No Google OAuth client, and no Microsoft app.
            GOOGLE_CALENDAR_SYNC_FEATURE,
            MICROSOFT_CALENDAR_SYNC_FEATURE,
            HUBSPOT_SYNC_FEATURE,
            OUTLOOK_MAIL_FEATURE,
        ]);
        assert_eq!(body["unavailableFeatures"], json!(lacks));
        // A blank list is no service.
        let (blank, _) = read(&[("COLLAB_ROOMS_URLS", " , ")]);
        assert!(!blank.live_editing);
    }

    #[test]
    fn offers_custom_mail_domains_with_an_mx() {
        let lacks = |vars: &[(&str, &str)]| {
            let (config, problems) = read(vars);
            assert!(problems.is_empty(), "{problems:?}");
            config
                .unavailable_features()
                .contains(&MAIL_DOMAINS_FEATURE)
        };
        assert!(lacks(&[]));
        assert!(lacks(&[("MAIL_MX_HOST", " ")]), "a blank MX is none");
        assert!(!lacks(&[("MAIL_MX_HOST", "mx.weldsuite.eu")]));
        assert!(!lacks(&[
            ("MAIL_MX_HOST", "mx.weldsuite.eu"),
            (
                "MTA_API_URL",
                "http://weldsuite-mta-api.weldsuite-mail.svc:8025"
            ),
            ("MTA_API_SECRET", "s3cret"),
        ]));
        // Half the MTA's settings: the server builds no adapter, so none is offered.
        assert!(lacks(&[
            ("MAIL_MX_HOST", "mx.weldsuite.eu"),
            (
                "MTA_API_URL",
                "http://weldsuite-mta-api.weldsuite-mail.svc:8025"
            ),
        ]));
    }

    #[test]
    fn offers_free_addresses_only_on_a_domain_of_its_own() {
        let lacks = |vars: &[(&str, &str)]| {
            let (config, problems) = read(vars);
            assert!(problems.is_empty(), "{problems:?}");
            config
                .unavailable_features()
                .contains(&MAIL_FREE_ADDRESSES_FEATURE)
        };
        let mx = ("MAIL_MX_HOST", "mx.weldsuite.eu");
        let eu = ("WELDMAIL_DOMAIN", "weldmail.eu");
        assert!(lacks(&[]));
        assert!(lacks(&[mx]), "no domain of its own");
        assert!(lacks(&[eu]), "no MX to receive on");
        assert!(!lacks(&[mx, eu]));

        // Global's domains stop the start instead of being handed out.
        for global in ["weldmail.com", "weldmail.org", "test.weldmail.com"] {
            let (config, problems) = read(&[mx, ("WELDMAIL_DOMAIN", global)]);
            assert_eq!(problems.len(), 1, "{global}: {problems:?}");
            assert!(problems[0].contains("Global's"), "{problems:?}");
            assert!(!config.mail.free_addresses);
        }
    }

    #[test]
    fn offers_dmarc_reports_with_a_report_address_and_custom_domains() {
        let lacks = |vars: &[(&str, &str)]| {
            let (config, problems) = read(vars);
            assert!(problems.is_empty(), "{problems:?}");
            config
                .unavailable_features()
                .contains(&MAIL_DMARC_REPORTS_FEATURE)
        };
        let mx = ("MAIL_MX_HOST", "mx.weldsuite.eu");
        let address = ("MAIL_DMARC_REPORTS_ADDRESS", "dmarc@reports.weldsuite.eu");
        assert!(lacks(&[]));
        assert!(lacks(&[mx]), "no report address");
        assert!(lacks(&[address]), "no custom domains");
        assert!(lacks(&[
            mx,
            ("MAIL_DMARC_REPORTS_ADDRESS", "not-an-address")
        ]));
        assert!(!lacks(&[mx, address]));
    }

    #[test]
    fn offers_the_credit_top_up_with_mollie() {
        let lacks = |vars: &[(&str, &str)]| {
            let (config, problems) = read(vars);
            assert!(problems.is_empty(), "{problems:?}");
            config
                .unavailable_features()
                .contains(&CREDIT_TOP_UP_FEATURE)
        };
        assert!(lacks(&[]));
        assert!(lacks(&[("MOLLIE_API_KEY", " ")]), "a blank key is none");
        assert!(!lacks(&[
            ("MOLLIE_API_KEY", "live_key"),
            ("PUBLIC_URL", "https://app.weldsuite.eu"),
        ]));
        // A key Mollie could never report payments for stops the start.
        let (config, problems) = read(&[("MOLLIE_API_KEY", "live_key")]);
        assert_eq!(problems.len(), 1, "{problems:?}");
        assert!(problems[0].contains("MOLLIE_WEBHOOK_URL"), "{problems:?}");
        assert!(!config.credit_top_up);
    }

    #[test]
    fn offers_plan_billing_with_mollie() {
        let full = [
            ("BILLING_PROVIDER", "mollie"),
            ("MOLLIE_API_KEY", "test_key"),
            ("PUBLIC_URL", "https://app.weldsuite.eu"),
            ("BILLING_ISSUER_WORKSPACE_ID", "ws_issuer"),
            ("BILLING_PAY_LINK_KEY", "0123456789abcdef0123456789abcdef"),
        ];
        let (off, problems) = read(&[]);
        assert!(problems.is_empty(), "{problems:?}");
        assert!(off.unavailable_features().contains(&BILLING_FEATURE));
        assert!(off.unavailable_features().contains(&REACH_BILLING_FEATURE));
        let mut body = json!({});
        off.describe(&mut body);
        assert!(
            body.get("billingProvider").is_none(),
            "absent without billing"
        );

        let (on, problems) = read(&full);
        assert!(problems.is_empty(), "{problems:?}");
        assert!(on.plan_billing);
        assert!(!on.unavailable_features().contains(&BILLING_FEATURE));
        // A connected WeldReach mailbox is never charged for.
        assert!(on.unavailable_features().contains(&REACH_BILLING_FEATURE));
        let mut body = json!({});
        on.describe(&mut body);
        assert_eq!(body["billingProvider"], "mollie");

        // Turned on but not configured: the start stops.
        let (half, problems) = read(&[("BILLING_PROVIDER", "mollie")]);
        assert_eq!(problems.len(), 1, "{problems:?}");
        assert!(
            problems[0].contains("BILLING_ISSUER_WORKSPACE_ID"),
            "{problems:?}"
        );
        assert!(!half.plan_billing);
    }

    #[test]
    fn offers_weldmeet_only_with_a_video_service() {
        let (none, _) = read(&[]);
        assert!(!none.offers(VIDEO_MODULE));
        assert!(none.offers("crm"), "other modules don't depend on video");
        let (livekit, problems) = read(&[
            ("LIVEKIT_URL", "wss://lk.example.eu"),
            ("LIVEKIT_API_KEY", "key"),
            ("LIVEKIT_API_SECRET", "secret"),
        ]);
        assert!(problems.is_empty(), "{problems:?}");
        assert!(livekit.offers(VIDEO_MODULE));
    }

    #[test]
    fn offers_weldvpn_only_with_its_control_server() {
        let (none, _) = read(&[]);
        assert!(!none.offers(VPN_MODULE));
        // A key that doesn't import stops the start instead of the first use.
        let (broken, problems) = read(&[
            ("WELDVPN_API_URL", "http://weldvpn"),
            ("WELDVPN_PUBLIC_URL", "https://vpn.example.eu"),
            ("WELDVPN_SIGNING_KEY", "nonsense"),
        ]);
        assert!(!broken.offers(VPN_MODULE));
        assert_eq!(problems.len(), 1, "{problems:?}");
        assert!(problems[0].contains("WELDVPN_SIGNING_KEY"), "{problems:?}");
    }

    #[test]
    fn reads_the_edition_and_the_public_settings() {
        let (config, problems) = read(&[
            ("EDITION", "eu"),
            (
                "PUBLIC_ENV",
                r#"{"VITE_MAPBOX_ACCESS_TOKEN":"pk.eu","VITE_MEETING_PORTAL_URL":" ","VITE_WELDPANEL_TOKEN":"wpk_eu"}"#,
            ),
        ]);
        assert!(problems.is_empty(), "{problems:?}");
        assert_eq!(config.edition, Edition::Eu);
        let mut body = json!({ "backend": "rust" });
        config.describe(&mut body);
        assert_eq!(body["edition"], "eu");
        // Blank values are left out, like unset ones.
        assert_eq!(
            body["env"],
            json!({ "VITE_MAPBOX_ACCESS_TOKEN": "pk.eu", "VITE_WELDPANEL_TOKEN": "wpk_eu" })
        );
    }

    #[test]
    fn names_the_livekit_server_the_clients_join() {
        let (config, problems) = read(&[
            ("VIDEO_PROVIDER", "livekit"),
            ("LIVEKIT_URL", "wss://lk.example.eu"),
            ("LIVEKIT_API_URL", "http://livekit.video:7880"),
            ("LIVEKIT_API_SECRET", "never-published"),
        ]);
        assert!(problems.is_empty(), "{problems:?}");
        let mut body = json!({});
        config.describe(&mut body);
        assert_eq!(body["videoProvider"], "livekit");
        // The address the browsers reach, never the in-cluster API URL.
        assert_eq!(body["videoUrl"], "wss://lk.example.eu");
        assert!(!body.to_string().contains("never-published"));
    }

    #[test]
    fn offers_calls_once_a_video_provider_is_configured() {
        let calls_hidden = |vars: &[(&str, &str)]| {
            let (config, problems) = read(vars);
            assert!(problems.is_empty(), "{problems:?}");
            config.unavailable_features().contains(&CHAT_CALLS_FEATURE)
        };
        assert!(calls_hidden(&[]));
        // LiveKit without its key pair can't mint a join token.
        assert!(calls_hidden(&[("LIVEKIT_URL", "wss://lk.example.eu")]));
        assert!(!calls_hidden(&[
            ("LIVEKIT_URL", "wss://lk.example.eu"),
            ("LIVEKIT_API_KEY", "key"),
            ("LIVEKIT_API_SECRET", "secret"),
        ]));
        assert!(!calls_hidden(&[
            ("CF_ACCOUNT_ID", "acc"),
            ("CF_REALTIME_APP_ID", "app"),
            ("CF_REALTIME_APP_SECRET", "secret"),
        ]));
    }

    #[test]
    fn refuses_anything_but_the_listed_public_settings() {
        let (config, problems) = read(&[
            ("EDITION", "global"),
            (
                "PUBLIC_ENV",
                r#"{"VITE_STRIPE_SECRET_KEY":"sk_live","VITE_MAPBOX_ACCESS_TOKEN":1}"#,
            ),
        ]);
        assert_eq!(problems.len(), 3, "{problems:?}");
        assert!(problems[0].contains("EDITION"));
        assert!(
            problems
                .iter()
                .any(|p| p.contains("VITE_STRIPE_SECRET_KEY") && p.contains("not a public"))
        );
        assert!(
            problems
                .iter()
                .any(|p| p.contains("VITE_MAPBOX_ACCESS_TOKEN must be a string"))
        );
        assert!(config.public_env.is_empty());

        let (_, problems) = read(&[("PUBLIC_ENV", "[]")]);
        assert_eq!(problems, ["PUBLIC_ENV must be a JSON object of strings"]);
    }

    /// The native apps' forced-update gate: `mobile.minVersions` when the
    /// install names a minimum, nothing at all when it doesn't.
    #[test]
    fn serves_the_mobile_minimum_versions_when_set() {
        let (unset, _) = read(&[]);
        let mut body = json!({});
        unset.describe(&mut body);
        assert!(body.get("mobile").is_none(), "no minimum, no mobile key");
        let (blank, problems) = read(&[("MOBILE_MIN_VERSIONS", " ")]);
        assert!(problems.is_empty(), "{problems:?}");
        assert!(blank.mobile_min_versions.is_empty());
        let (empty, problems) = read(&[("MOBILE_MIN_VERSIONS", "{}")]);
        assert!(problems.is_empty(), "{problems:?}");
        let mut body = json!({});
        empty.describe(&mut body);
        assert!(body.get("mobile").is_none(), "an empty map is none");

        let (config, problems) = read(&[(
            "MOBILE_MIN_VERSIONS",
            r#"{"weldpass":"2.0.0","welddesk":" 10.4.12 "}"#,
        )]);
        assert!(problems.is_empty(), "{problems:?}");
        let mut body = json!({});
        config.describe(&mut body);
        assert_eq!(
            body["mobile"],
            json!({ "minVersions": { "weldpass": "2.0.0", "welddesk": "10.4.12" } })
        );
    }

    /// A typo'd app code would gate nothing, and the apps drop what follows a
    /// `-`: both stop the start instead.
    #[test]
    fn refuses_unknown_apps_and_loose_versions() {
        let (config, problems) = read(&[(
            "MOBILE_MIN_VERSIONS",
            r#"{"weldpas":"2.0.0","desk":"1.0.0","weldpass":"2.0"}"#,
        )]);
        assert_eq!(problems.len(), 3, "{problems:?}");
        assert!(
            problems
                .iter()
                .any(|p| p == "MOBILE_MIN_VERSIONS: weldpas is not an app code")
        );
        assert!(
            problems
                .iter()
                .any(|p| p.contains("desk is not an app code (did you mean welddesk?)"))
        );
        assert!(
            problems
                .iter()
                .any(|p| p.contains("weldpass must be a version like \"2.0.0\", not \"2.0\""))
        );
        assert!(config.mobile_min_versions.is_empty());

        for version in [
            json!("2.0.0-beta.1"),
            json!("2.0.0+build"),
            json!("v2.0.0"),
            json!("02.0.0"),
            json!("2.0.0.1"),
            json!("2..0"),
            json!("2.0.99999999999"),
            json!(""),
            json!(2),
            json!(null),
        ] {
            let raw = json!({ "weldpass": version }).to_string();
            let (config, problems) = read(&[("MOBILE_MIN_VERSIONS", raw.as_str())]);
            assert_eq!(problems.len(), 1, "{raw}: {problems:?}");
            assert!(config.mobile_min_versions.is_empty(), "{raw}");
        }
        for version in ["0.0.0", "2.0.0", "10.20.30"] {
            assert!(is_release_version(version), "{version}");
        }

        let (_, problems) = read(&[("MOBILE_MIN_VERSIONS", r#"["weldpass"]"#)]);
        assert_eq!(problems.len(), 1, "{problems:?}");
        assert!(problems[0].starts_with("MOBILE_MIN_VERSIONS must be a JSON object"));
    }

    #[test]
    fn phone_number_purchase_follows_the_didww_settings() {
        let mut problems = Vec::new();
        let off = EditionConfig::from_lookup(&|_| None, &mut problems);
        assert!(
            off.unavailable_features()
                .contains(&PHONE_NUMBER_PURCHASE_FEATURE)
        );
        let configured = |name: &str| {
            match name {
                "DIDWW_API_KEY" => Some("key"),
                "DIDWW_CALLBACK_SECRET" => Some("secret"),
                "DIDWW_CALLBACK_BASE_URL" => Some("https://api.example.com"),
                "DIDWW_INBOUND_TRUNK_ID" => Some("trunk"),
                _ => None,
            }
            .map(str::to_owned)
        };
        let on = EditionConfig::from_lookup(&configured, &mut problems);
        assert!(problems.is_empty(), "{problems:?}");
        assert!(
            !on.unavailable_features()
                .contains(&PHONE_NUMBER_PURCHASE_FEATURE)
        );
        // Half configured is not configured: the callbacks would never verify.
        let without_secret = |name: &str| {
            (name != "DIDWW_CALLBACK_SECRET")
                .then(|| configured(name))
                .flatten()
        };
        let half = EditionConfig::from_lookup(&without_secret, &mut problems);
        assert!(
            half.unavailable_features()
                .contains(&PHONE_NUMBER_PURCHASE_FEATURE)
        );
    }

    /// Google Calendar's sync is offered once the install has the OAuth
    /// client it signs in with, both halves, whatever the edition; the CRM
    /// sync and the other integrations stay behind `integration-sync`.
    #[test]
    fn peppol_follows_its_access_point() {
        let (off, _) = read(&[("PEPPOL_PROVIDER", "e-invoice.be"), ("PEPPOL_API_KEY", " ")]);
        assert!(off.unavailable_features().contains(&BOOKS_PEPPOL_FEATURE));
        let (other, _) = read(&[("PEPPOL_PROVIDER", "other"), ("PEPPOL_API_KEY", "key")]);
        assert!(other.unavailable_features().contains(&BOOKS_PEPPOL_FEATURE));
        let (on, _) = read(&[
            ("PEPPOL_PROVIDER", "e-invoice.be"),
            ("PEPPOL_API_KEY", "key"),
        ]);
        assert!(!on.unavailable_features().contains(&BOOKS_PEPPOL_FEATURE));
    }

    #[test]
    fn google_calendar_sync_follows_its_oauth_client() {
        let lacks = |vars: &[(&str, &str)]| {
            let (config, problems) = read(vars);
            assert!(problems.is_empty(), "{problems:?}");
            config
                .unavailable_features()
                .contains(&GOOGLE_CALENDAR_SYNC_FEATURE)
        };
        assert!(lacks(&[]));
        assert!(lacks(&[(
            "GOOGLE_CALENDAR_CLIENT_ID",
            "id.apps.googleusercontent.com"
        )]));
        assert!(lacks(&[
            ("GOOGLE_CALENDAR_CLIENT_ID", "id.apps.googleusercontent.com"),
            ("GOOGLE_CALENDAR_CLIENT_SECRET", " "),
        ]));
        // The workflow integrations' client is another setting.
        assert!(lacks(&[
            ("GOOGLE_CLIENT_ID", "id.apps.googleusercontent.com"),
            ("GOOGLE_CLIENT_SECRET", "secret"),
        ]));
        for edition in ["eu", "self-hosted"] {
            let (on, problems) = read(&[
                ("EDITION", edition),
                ("GOOGLE_CALENDAR_CLIENT_ID", "id.apps.googleusercontent.com"),
                ("GOOGLE_CALENDAR_CLIENT_SECRET", "secret"),
            ]);
            assert!(problems.is_empty(), "{problems:?}");
            assert!(on.google_calendar_sync, "{edition}");
            let offered = on.unavailable_features();
            assert!(
                !offered.contains(&GOOGLE_CALENDAR_SYNC_FEATURE),
                "{edition}"
            );
            assert!(offered.contains(&"integration-sync"), "{edition}");
        }
        assert!(!UNAVAILABLE_FEATURES.contains(&GOOGLE_CALENDAR_SYNC_FEATURE));
    }

    #[test]
    fn outlook_mail_needs_the_microsoft_app_and_the_mail_queue() {
        let app = [
            ("MICROSOFT_CLIENT_ID", "id"),
            ("MICROSOFT_CLIENT_SECRET", "secret"),
        ];
        let queue = ("NATS_MAIL_INBOUND_SUBJECT", "mail.inbound");
        for lacking in [&app[..], &[queue], &[]] {
            let (off, _) = read(lacking);
            assert!(
                off.unavailable_features().contains(&OUTLOOK_MAIL_FEATURE),
                "{lacking:?}"
            );
        }
        let (on, _) = read(&[app[0], app[1], queue]);
        assert!(!on.unavailable_features().contains(&OUTLOOK_MAIL_FEATURE));
    }

    #[test]
    fn hubspot_sync_follows_its_app() {
        let app = [("HUBSPOT_CLIENT_ID", "id"), ("HUBSPOT_CLIENT_SECRET", "s")];
        let (off, _) = read(&app[..1]);
        assert!(off.unavailable_features().contains(&HUBSPOT_SYNC_FEATURE));
        let (on, _) = read(&app);
        assert!(!on.unavailable_features().contains(&HUBSPOT_SYNC_FEATURE));
    }

    #[test]
    fn outlook_calendar_sync_follows_the_microsoft_app() {
        let (off, _) = read(&[("MICROSOFT_CLIENT_ID", "id")]);
        assert!(
            off.unavailable_features()
                .contains(&MICROSOFT_CALENDAR_SYNC_FEATURE)
        );
        let (on, _) = read(&[
            ("MICROSOFT_CLIENT_ID", "id"),
            ("MICROSOFT_CLIENT_SECRET", "secret"),
        ]);
        assert!(
            !on.unavailable_features()
                .contains(&MICROSOFT_CALENDAR_SYNC_FEATURE)
        );
        assert!(
            on.unavailable_features()
                .contains(&GOOGLE_CALENDAR_SYNC_FEATURE)
        );
    }

    /// Recording needs the call engine with its recorder and the private
    /// bucket; transcripts need that and an AI provider.
    #[test]
    fn call_recording_follows_the_recorder_and_the_private_bucket() {
        let all = [
            ("LIVEKIT_URL", "wss://lk.example.eu"),
            ("LIVEKIT_API_KEY", "key"),
            ("LIVEKIT_API_SECRET", "secret"),
            ("LIVEKIT_SIP_OUTBOUND_TRUNK_ID", "ST_1"),
            ("LIVEKIT_EGRESS_ENABLED", "true"),
            ("S3_ENDPOINT", "https://s3.example.eu"),
            ("S3_BUCKET_PRIVATE", "private"),
            ("S3_ACCESS_KEY_ID", "id"),
            ("S3_SECRET_ACCESS_KEY", "secret"),
        ];
        let (on, problems) = read(&all);
        assert!(problems.is_empty(), "{problems:?}");
        let lacks = on.unavailable_features();
        assert!(!lacks.contains(&CALL_RECORDING_FEATURE));
        assert!(
            lacks.contains(&CALL_TRANSCRIPTION_FEATURE),
            "no AI provider"
        );
        let with_ai = EditionConfig {
            ai: Some(json!({ "defaultProvider": "mistral" })),
            ..on
        };
        assert!(
            !with_ai
                .unavailable_features()
                .contains(&CALL_TRANSCRIPTION_FEATURE)
        );
        for missing in [
            "LIVEKIT_EGRESS_ENABLED",
            "S3_BUCKET_PRIVATE",
            "LIVEKIT_SIP_OUTBOUND_TRUNK_ID",
        ] {
            let lookup = |name: &str| {
                all.iter()
                    .find(|(key, _)| *key == name && name != missing)
                    .map(|(_, value)| (*value).to_owned())
            };
            let mut problems = Vec::new();
            let off = EditionConfig {
                ai: Some(json!({ "defaultProvider": "mistral" })),
                ..EditionConfig::from_lookup(&lookup, &mut problems)
            };
            let lacks = off.unavailable_features();
            assert!(lacks.contains(&CALL_RECORDING_FEATURE), "{missing}");
            assert!(lacks.contains(&CALL_TRANSCRIPTION_FEATURE), "{missing}");
        }
    }

    /// Inbound calls need the call engine with its inbound trunk and rule,
    /// the call worker (and the address it fetches greetings from) and the
    /// private bucket.
    #[test]
    fn call_inbound_follows_the_engine_the_worker_and_the_private_bucket() {
        let all = [
            ("LIVEKIT_URL", "wss://lk.example.eu"),
            ("LIVEKIT_API_KEY", "key"),
            ("LIVEKIT_API_SECRET", "secret"),
            ("LIVEKIT_SIP_OUTBOUND_TRUNK_ID", "ST_1"),
            ("LIVEKIT_SIP_INBOUND_TRUNK_ID", "ST_in"),
            ("LIVEKIT_SIP_DISPATCH_RULE_ID", "SDR_1"),
            ("CALL_WORKER_URL", "http://call-worker.ns.svc:8090"),
            ("CALL_WORKER_SECRET", "worker-secret"),
            ("CALL_SERVER_URL", "http://weldsuite.ns.svc:8080"),
            ("S3_ENDPOINT", "https://s3.example.eu"),
            ("S3_BUCKET_PRIVATE", "private"),
        ];
        let (on, problems) = read(&all);
        assert!(problems.is_empty(), "{problems:?}");
        assert!(on.call_inbound);
        assert!(!on.unavailable_features().contains(&CALL_INBOUND_FEATURE));
        // The AI agent has a switch of its own, and needs the AI.
        assert!(
            on.unavailable_features()
                .contains(&CALL_VOICE_AGENT_FEATURE)
        );
        let mut switched = all.to_vec();
        switched.push(("CALL_VOICE_AGENT_ENABLED", "true"));
        let (mut agent, _) = read(&switched);
        assert!(
            agent
                .unavailable_features()
                .contains(&CALL_VOICE_AGENT_FEATURE)
        );
        agent.ai = Some(json!({}));
        assert!(
            !agent
                .unavailable_features()
                .contains(&CALL_VOICE_AGENT_FEATURE)
        );
        // The recorder is its own switch.
        assert!(on.unavailable_features().contains(&CALL_RECORDING_FEATURE));
        for (missing, _) in all {
            let without: Vec<(&str, &str)> = all
                .iter()
                .copied()
                .filter(|(name, _)| *name != missing)
                .collect();
            let (off, _) = read(&without);
            assert!(
                off.unavailable_features().contains(&CALL_INBOUND_FEATURE),
                "{missing}"
            );
        }
        // A blank value is not set.
        let blank: Vec<(&str, &str)> = all
            .iter()
            .map(|&(name, value)| {
                if name == "CALL_WORKER_SECRET" {
                    (name, " ")
                } else {
                    (name, value)
                }
            })
            .collect();
        assert!(!read(&blank).0.call_inbound);
        // Nothing configured: off, and listed as unavailable.
        let (none, _) = read(&[]);
        assert!(none.unavailable_features().contains(&CALL_INBOUND_FEATURE));
    }

    #[test]
    fn domain_purchase_needs_billing_the_registrar_and_the_dns_host() {
        let billing = [
            ("BILLING_PROVIDER", "mollie"),
            ("MOLLIE_API_KEY", "test_key"),
            ("PUBLIC_URL", "https://app.weldsuite.eu"),
            ("BILLING_ISSUER_WORKSPACE_ID", "ws_issuer"),
            ("BILLING_PAY_LINK_KEY", "0123456789abcdef0123456789abcdef"),
        ];
        let domains = [
            ("REALTIME_REGISTER_API_KEY", "rtr_key"),
            ("REALTIME_REGISTER_CUSTOMER", "weldsuite"),
            ("REALTIME_REGISTER_CONTACT_ADMIN", "weldsuite-admin"),
            ("HETZNER_DNS_API_TOKEN", "hetzner_token"),
        ];
        let all: Vec<(&str, &str)> = billing.iter().chain(&domains).copied().collect();
        let (on, problems) = read(&all);
        assert!(problems.is_empty(), "{problems:?}");
        assert!(!on.unavailable_features().contains(&DOMAIN_PURCHASE_FEATURE));
        // Without plan billing nothing can be paid.
        let (unpaid, _) = read(&domains);
        assert!(
            unpaid
                .unavailable_features()
                .contains(&DOMAIN_PURCHASE_FEATURE)
        );
        // Each of the registrar's and the DNS host's settings is needed.
        for (missing, _) in domains {
            let without: Vec<(&str, &str)> = all
                .iter()
                .copied()
                .filter(|(name, _)| *name != missing)
                .collect();
            let (config, _) = read(&without);
            assert!(
                config
                    .unavailable_features()
                    .contains(&DOMAIN_PURCHASE_FEATURE),
                "{missing}"
            );
        }
    }

    #[test]
    fn feature_names_are_kebab_case_and_unique() {
        let mut seen = std::collections::BTreeSet::new();
        for feature in UNAVAILABLE_FEATURES.iter().chain(AI_FEATURES).chain([
            &MAIL_DOMAINS_FEATURE,
            &MAIL_FREE_ADDRESSES_FEATURE,
            &MAIL_DMARC_REPORTS_FEATURE,
            &COLLAB_ROOMS_FEATURE,
            &PHONE_NUMBER_PURCHASE_FEATURE,
            &GOOGLE_CALENDAR_SYNC_FEATURE,
            &BOOKS_PEPPOL_FEATURE,
            &MICROSOFT_CALENDAR_SYNC_FEATURE,
            &HUBSPOT_SYNC_FEATURE,
            &OUTLOOK_MAIL_FEATURE,
            &CALL_RECORDING_FEATURE,
            &CALL_INBOUND_FEATURE,
            &CALL_VOICE_AGENT_FEATURE,
            &CALL_TRANSCRIPTION_FEATURE,
            &AGENT_REPLY_REPORTS_FEATURE,
            &DOMAIN_PURCHASE_FEATURE,
            &REACH_BILLING_FEATURE,
            &CHAT_CALLS_FEATURE,
            &SSO_CONNECTIONS_FEATURE,
            &AGENT_SANDBOX_FEATURE,
            &PANEL_ANALYTICS_FEATURE,
            &OUTSIDE_EU_SERVICES_FEATURE,
        ]) {
            assert!(
                feature.chars().all(|c| c.is_ascii_lowercase() || c == '-'),
                "{feature}"
            );
            assert!(seen.insert(*feature), "{feature} twice");
        }
    }
}
