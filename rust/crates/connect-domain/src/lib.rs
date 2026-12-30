//! WeldConnect's store and accounting connectors: `@weldsuite/connect-domain`
//! (`packages/domains/connect`) with what it needs of `@weldsuite/connectors`
//! (`packages/core/connectors`), behind the `/api/connectors` routes
//! (`weldsuite-core-integrations`), and what the core integration routes
//! share with WeldConnect (`weldsuite-connect`).
//!
//! - [`catalog`]: the connector catalog and default field mappings
//!   (`rust/catalogs/connectors.json`, exported by `pnpm rust:catalogs`);
//! - [`connections`]: `connector_connections`, stored credentials, the
//!   client's view of a connection, sync runs and imported records;
//! - [`clients`]: the WooCommerce, Shopify and Picqer clients (product
//!   writes, the credential test) with their retries and error kinds;
//! - [`crypto`]: field encryption as the connectors and integrations read it;
//! - [`github_app`]: the WeldSuite GitHub App's JWT, installation tokens and
//!   repository list (`github/app-auth`), which WeldConnect, the core
//!   integration routes and WeldMerge share;
//! - [`github_connections`]: the workspace's GitHub App installation (a
//!   WeldMerge connection) in the shape connect-api's routes answer;
//! - [`workflow_catalog`]: the workflow integration definitions and the
//!   outbound webhook events of `rust/catalogs/weldconnect.json`;
//! - [`install_state`], [`github_user`]: the App's install redirect, its
//!   single-use signed state and the proof that the installer can reach the
//!   installation it names (`github/install-state`, `github/user-installations`);
//! - [`moneybird`], [`lists`], [`provider`]: the provider clients'
//!   reads, behind one [`provider::ProviderClient`];
//! - [`sync`], [`ingest`], [`mappers`], [`tables`]: the sync engine
//!   (`connectors/sync.ts`, `ingest.ts`, the mappers);
//! - [`auth`]: WooCommerce's app authorisation and the Moneybird and Exact Online OAuth
//!   flow;
//! - [`webhooks`]: provider webhook registration and ingest;
//! - [`moneybird_push`]: the WeldBooks to Moneybird push;
//! - [`catchup`]: the connector catch-up's due times and probe;
//! - [`odoo`]: the Odoo connector (client, syncs, mappers), for WeldStash
//!   replenishment, on this backend only;
//! - [`bol`]: the bol marketplace connector: orders in, offers, stock and
//!   shipments out;
//! - [`exact`]: the Exact Online connector: contacts, sales and purchase
//!   invoices in (ADR INT-017);
//! - [`feeds`]: reading RSS and Atom feeds, for WeldConnect's feed trigger;
//! - [`square`]: the Square connector, which syncs nothing and holds the
//!   token the apps' `/v1/square` calls use (ADR INT-015).
//!
//! The Picqer push (`publish-picqer.ts`) is connect-api's own and lives in
//! `weldsuite-core-integrations` on [`clients::Picqer::send`].

// The sync engine and mappers mirror long TypeScript functions one for one,
// and read JSON numbers as JavaScript does.
#![allow(
    clippy::too_many_lines,
    clippy::too_many_arguments,
    clippy::single_match_else,
    clippy::cast_possible_truncation,
    clippy::cast_precision_loss,
    clippy::cast_sign_loss
)]

pub mod auth;
pub mod bol;
pub mod catalog;
pub mod catchup;
pub mod clients;
pub mod connections;
pub mod crypto;
pub mod exact;
pub mod feeds;
pub mod github_app;
pub mod github_connections;
pub mod github_user;
pub mod ingest;
pub mod install_state;
pub mod js;
pub mod lists;
pub mod mappers;
pub mod moneybird;
pub mod moneybird_push;
pub mod moneybird_webhooks;
pub mod oauth_callback;
pub mod odoo;
pub mod provider;
pub mod square;
pub mod sync;
pub mod tables;
pub mod webhooks;
pub mod workflow_catalog;
