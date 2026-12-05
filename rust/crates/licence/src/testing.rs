//! The test key, for tests only: compiled with `cfg(test)` or the `test-key`
//! feature, which crates enable in `[dev-dependencies]` and nowhere else.
//! Its private half is public in this repository, so no release build may
//! ever trust it: it is not in [`crate::RELEASE_KEYS`], and a test there
//! says so.
//!
//! The seed is SHA-256 of `weldsuite licence test key 1`; the vectors in
//! `src/tests.rs` were signed with it by Node's own Ed25519, so they check
//! this crate against another implementation.

use time::OffsetDateTime;
use time::macros::datetime;

use crate::{Keyring, Licence, LicenceError, Modules, PublicKey, hex32};

/// The test key's id.
pub const TEST_KEY_ID: &str = "test-1";

/// The test key's private seed.
pub const TEST_SEED: [u8; 32] =
    hex32("c915f4544269be0d0ed65975abbba1cd7a17abb437097c19b6cb92101a28f62c");

/// The test key's public half.
pub const TEST_PUBLIC_KEY: PublicKey = PublicKey::hex(
    TEST_KEY_ID,
    "3aeaf57593745b0590640df421af007d0913d8ed61c1180497766e4057c09a69",
);

/// A keyring that trusts the test key only.
pub fn keyring() -> Keyring {
    Keyring::from_keys(&[TEST_PUBLIC_KEY])
}

/// A licence under the test key: 25 seats, WeldCRM and WeldDesk, valid
/// from 2026-01-01 until `expires`.
pub fn licence(expires: OffsetDateTime) -> Licence {
    Licence {
        id: "lic_test".to_owned(),
        kid: TEST_KEY_ID.to_owned(),
        customer: "Acme B.V.".to_owned(),
        edition: "self-hosted".to_owned(),
        seats: Some(25),
        modules: Modules::Only(vec!["weldcrm".to_owned(), "welddesk".to_owned()]),
        support: "standard".to_owned(),
        lts: true,
        issued: datetime!(2026-01-01 00:00 UTC),
        not_before: datetime!(2026-01-01 00:00 UTC),
        expires,
    }
}

/// `licence` signed with the test key.
///
/// # Panics
///
/// When `licence` breaks a field rule.
pub fn sign(licence: &Licence) -> String {
    try_sign(licence).expect("a valid test licence")
}

/// `licence` signed with the test key, or why it can't be.
pub fn try_sign(licence: &Licence) -> Result<String, LicenceError> {
    crate::sign_with_seed(licence, &TEST_SEED)
}
