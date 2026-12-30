//! The Exact Online connector: contacts, sales invoices and purchase
//! invoices of an Exact Online administration ("division") into `WeldBooks`.
//!
//! - [`client`]: the REST API, whose records come out in the shape the
//!   accounting mappers already read (the one Moneybird sends), so ingest,
//!   field mappings and the connection screen need nothing of their own;
//! - [`auth`]: the OAuth token calls, and renewing a connection's tokens.
//!
//! It is a poll connector: every quarter of an hour the catch-up asks whether
//! anything changed. Bookings (`SalesEntries`, `PurchaseEntries`) carry no
//! payment status, so each document comes with its payment terms
//! (`cashflow/Receivables`, `cashflow/Payments`), and a changed term brings
//! its document again.
//!
//! Products are left out, as are bank lines (`WeldBooks` has its own bank
//! feeds) and document files.
//!
//! An app registered with Exact belongs to one country's Exact Online. This
//! is the Dutch one ([`HOST`]).

pub mod auth;
pub mod client;

#[cfg(test)]
mod db_tests;
#[cfg(test)]
mod fake;

pub use auth::ExactApp;
pub use client::Exact;

pub const PROVIDER: &str = "exact";
pub const HOST: &str = "https://start.exactonline.nl";
