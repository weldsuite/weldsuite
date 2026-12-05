//! The public keys a release build trusts.
//!
//! **Adding a key is one line.** The licensor prints it ready to paste
//! (`weldsuite-licensor pubkey`, or `issue`'s last line):
//!
//! ```text
//! PublicKey::hex("weldsuite-2027-1", "<the 32-byte Ed25519 public key in hex>"),
//! ```
//!
//! A key id is never reused for another key. To rotate, add the new key next
//! to the old one, issue new licences under it, and remove the old line only
//! once no licence signed by it is still in use: a licence names its key, so
//! one release can trust both.
//!
//! The list is empty until the owner's production key, generated on a
//! hardware token, lands. With it empty a release build trusts no token:
//! `serve` refuses to start with one, and installs without one run as the
//! community edition. The test key lives in `crate::testing`, never here.

use crate::PublicKey;

/// The keys every licence a release build accepts is signed by.
pub const RELEASE_KEYS: &[PublicKey] = &[];
