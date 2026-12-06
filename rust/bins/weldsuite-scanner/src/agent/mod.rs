//! The scanner pod's agent (`weldsuite-scanner agent`): an HTTP server on
//! [`weldsuite_merge_scan::AGENT_PORT`] that takes one snapshot, runs one
//! scan and exits when idle.

mod archive;
mod diff;
mod server;

pub(crate) use server::run;
