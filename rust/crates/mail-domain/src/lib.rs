//! `@weldsuite/mail-domain` (`packages/domains/mail`): what the modules that
//! read or send mail share. One Rust module per TypeScript subpath, so the
//! Calendar, Desk and Mail ports extend it in place:
//!
//! - [`access`] (`./access`): who may open a mailbox (MAIL-003), a person
//!   or, through the public API, the workspace (shared mailboxes only).
//! - [`accounts`], [`attachments`], [`drafts`], [`folders`], [`uploads`]:
//!   what the public API (`/v1/mail-*`) reads and writes beside the store.
//! - [`follow_ups`]: "remind me if nobody replies" on sent mail.
//! - [`forward`] (`forwardAndPersist`): the platform's forward and the
//!   public API's.
//! - [`analytics`]: WeldMail's Analytics overview (ADR EVT-023): received
//!   and sent mail, first reply time and unanswered threads, per mailbox.
//! - [`signatures`]: which signature a person or the workspace may use,
//!   the default for a mailbox, and putting it in a body.
//! - [`ai_usage`]: the ops ledger row of the model calls mail makes at
//!   WeldSuite's cost (the auto-labels and the outbound review).
//! - [`store`] (`./store`): a workspace's mailbox contents. On Kubernetes
//!   they stay in the tenant Postgres tables (`weldmail-mailbox-store` is
//!   `postgres` there, MAIL-010); the Durable Object modes are
//!   TypeScript-only.
//! - [`outbound`] (`./outbound`): the outbound guard; the Mail-outbound
//!   workstream fills it in.
//! - [`domains`]: the `MailDomains` port for custom domains on Kubernetes
//!   (MAIL-010), in place of the Cloudflare Email Routing API; [`mta_domains`]
//!   is its client for the EU edition's own MTA (MAIL-011).
//! - [`dmarc_reports`]: a custom domain's stored DMARC reports, summed, and the
//!   advice on a stricter policy (MAIL-015).
//! - [`sender_rules`]: Block sender's and Not spam's rules for one address;
//!   "Not spam" makes the allow rule the inbound spam scorer honours.
//! - [`phishing`]: how strict a workspace's phishing checks are, and the senders
//!   its people reported (MAIL-021).
//! - [`threats`], [`threat_feeds`]: the link checks behind WeldMail's threat
//!   protection (EU and self-hosted only) and the feeds they read.
//!
//! Small on purpose: add what a ported route uses, with the TypeScript
//! function it mirrors named in its doc comment.

pub mod access;
pub mod accounts;
pub mod ai_usage;
pub mod ai_writing;
pub mod analytics;
pub mod attachments;
pub mod contacts;
pub mod dmarc_reports;
pub mod domains;
pub mod draft_answers;
pub mod drafts;
pub mod folders;
pub mod follow_ups;
pub mod forward;
pub mod groups;
pub mod html;
pub mod labels;
pub mod messages;
pub mod mta_domains;
pub mod notices;
pub mod outbound;
pub mod personal_mailbox;
pub mod phishing;
pub mod purge;
pub mod recipients;
pub mod send;
pub mod sender_rules;
pub mod signatures;
pub mod store;
pub mod text;
pub mod threads;
pub mod threat_feeds;
pub mod threats;
pub mod uploads;
pub mod variables;
