//! E-invoices over Peppol (edition feature `books-peppol`).
//!
//! - [`participant`]: the ids companies are addressed by.
//! - [`ubl`]: an invoice or credit note as Peppol BIS Billing 3.0.
//! - [`read`]: a received e-invoice.
//! - [`access_point`]: the company that connects the install to the network,
//!   behind one type, so another one can take its place.
//!
//! The install has one account at the access point; every legal entity that
//! joins gets a company of its own there (`peppol_registrations`). An install
//! without an account ([`access_point::AccessPoint::from_env`]) has no Peppol.

pub mod access_point;
pub mod participant;
pub mod read;
pub mod ubl;
mod xml;

pub use participant::ParticipantId;
