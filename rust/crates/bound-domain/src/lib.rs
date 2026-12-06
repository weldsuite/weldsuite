//! `WeldBound`'s shared logic (ADR BOUND): the block document and its
//! validation, rendering to email-safe HTML, merge tags, per-recipient
//! personalisation, signed tokens and public URLs, and starter templates.
//!
//! The document, renderer, merge tags, tokens and starters are pure (no
//! database, no network). Consent, the send pipeline, delivery events,
//! engagement and signups work on the tenant and master databases. The
//! module crate (`weldsuite-bound`), the binary's crons and consumers, the
//! forms step, the public API and the MCP server build on it.

pub mod audience;
pub mod campaigns;
pub mod checks;
pub mod config;
pub mod consent;
pub mod delivery;
pub mod document;
pub mod doi;
pub mod email;
pub mod engagement;
pub mod merge;
pub mod people;
pub mod personalize;
pub mod policy;
pub mod quota;
pub mod render;
pub mod send;
pub mod signup;
pub mod starters;
pub mod submit;
pub mod text;
pub mod tokens;
