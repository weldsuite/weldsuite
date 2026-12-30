//! `WeldMail` mailboxes connected at Outlook (ADR MAIL-022): a person signs in
//! with their Microsoft account and their mailbox opens in `WeldMail` like
//! any other. Its mail stays at Microsoft: this reads new messages from
//! there and hands what is written here to Microsoft to send.
//!
//! - [`graph`]: the sign-in, its tokens and the requests to Microsoft Graph;
//! - [`account`]: the connection on the `mail_accounts` row;
//! - [`sync`]: reading the Inbox and Sent Items, in `weldsuite consume`, on
//!   the `mail.inbound` stream;
//! - [`send`][]: [`ConnectedMailboxes`](weldsuite_mail_domain::outbound::ConnectedMailboxes)
//!   over Graph;
//! - [`due`]: the catch-up for a notification that never came.
//!
//! Microsoft is outside the EU: nothing goes there while the workspace has it
//! switched off (ADR OPS-026).

pub mod account;
pub mod due;
pub mod graph;
pub mod send;
pub mod sync;
mod turn;

pub use graph::{GraphError, Outlook};
pub use send::OutlookSender;
pub use sync::{OutlookMailRouter, SyncRequest, request_sync};
