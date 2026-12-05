//! Test vectors, signed by Node's Ed25519 (`crypto.sign`) with the test key
//! (`crate::testing`), and a second key no keyring trusts (seed SHA-256 of
//! `weldsuite licence test key 2 (not trusted)`).

use time::macros::datetime;

use crate::testing::{self, TEST_PUBLIC_KEY, TEST_SEED};
use crate::{
    Keyring, LicenceError, Modules, PublicKey, State, Status, check, decode_unverified, hex32,
    public_key_of_seed, sign_with_seed, verify,
};

/// 25 seats, WeldCRM and WeldDesk, standard support, LTS, valid 2026-01-01
/// to 2027-01-01.
const VALID: &str = "wsl1.eyJpZCI6ImxpY190ZXN0X3ZhbGlkIiwia2lkIjoidGVzdC0xIiwiY3VzdG9tZXIiOiJBY21lIEIuVi4iLCJlZGl0aW9uIjoic2VsZi1ob3N0ZWQiLCJzZWF0cyI6MjUsIm1vZHVsZXMiOlsid2VsZGNybSIsIndlbGRkZXNrIl0sInN1cHBvcnQiOiJzdGFuZGFyZCIsImx0cyI6dHJ1ZSwiaXNzdWVkIjoiMjAyNi0wMS0wMVQwMDowMDowMFoiLCJub3RCZWZvcmUiOiIyMDI2LTAxLTAxVDAwOjAwOjAwWiIsImV4cGlyZXMiOiIyMDI3LTAxLTAxVDAwOjAwOjAwWiJ9.Yb9I8XChugDavbQdFdeJrVpRDhrKVySJyRWSeOAO2g52jSAxTaFGLef8tq7aJZlrUPIbLNe2RThXyIxDg0SaDg";

/// [`VALID`] with `seats` raised to 2500 and the signature kept.
const TAMPERED: &str = "wsl1.eyJpZCI6ImxpY190ZXN0X3ZhbGlkIiwia2lkIjoidGVzdC0xIiwiY3VzdG9tZXIiOiJBY21lIEIuVi4iLCJlZGl0aW9uIjoic2VsZi1ob3N0ZWQiLCJzZWF0cyI6MjUwMCwibW9kdWxlcyI6WyJ3ZWxkY3JtIiwid2VsZGRlc2siXSwic3VwcG9ydCI6InN0YW5kYXJkIiwibHRzIjp0cnVlLCJpc3N1ZWQiOiIyMDI2LTAxLTAxVDAwOjAwOjAwWiIsIm5vdEJlZm9yZSI6IjIwMjYtMDEtMDFUMDA6MDA6MDBaIiwiZXhwaXJlcyI6IjIwMjctMDEtMDFUMDA6MDA6MDBaIn0.Yb9I8XChugDavbQdFdeJrVpRDhrKVySJyRWSeOAO2g52jSAxTaFGLef8tq7aJZlrUPIbLNe2RThXyIxDg0SaDg";

/// Key id `test-9`, which no keyring has, signed with the untrusted key.
const UNKNOWN_KID: &str = "wsl1.eyJpZCI6ImxpY190ZXN0X3Vua25vd25fa2lkIiwia2lkIjoidGVzdC05IiwiY3VzdG9tZXIiOiJBY21lIEIuVi4iLCJlZGl0aW9uIjoic2VsZi1ob3N0ZWQiLCJzZWF0cyI6MjUsIm1vZHVsZXMiOlsid2VsZGNybSIsIndlbGRkZXNrIl0sInN1cHBvcnQiOiJzdGFuZGFyZCIsImx0cyI6dHJ1ZSwiaXNzdWVkIjoiMjAyNi0wMS0wMVQwMDowMDowMFoiLCJub3RCZWZvcmUiOiIyMDI2LTAxLTAxVDAwOjAwOjAwWiIsImV4cGlyZXMiOiIyMDI3LTAxLTAxVDAwOjAwOjAwWiJ9.3T9zz3K49gGvVWX6-DezsqxXBRRdB5SYhQDrr4Aqp2BVR3uKG5NqirN_Ejx7QGVIsp8kCWchtusqE8cG9QUSBg";

/// Claims key id `test-1` but is signed with the untrusted key.
const WRONG_KEY: &str = "wsl1.eyJpZCI6ImxpY190ZXN0X3dyb25nX2tleSIsImtpZCI6InRlc3QtMSIsImN1c3RvbWVyIjoiQWNtZSBCLlYuIiwiZWRpdGlvbiI6InNlbGYtaG9zdGVkIiwic2VhdHMiOjI1LCJtb2R1bGVzIjpbIndlbGRjcm0iLCJ3ZWxkZGVzayJdLCJzdXBwb3J0Ijoic3RhbmRhcmQiLCJsdHMiOnRydWUsImlzc3VlZCI6IjIwMjYtMDEtMDFUMDA6MDA6MDBaIiwibm90QmVmb3JlIjoiMjAyNi0wMS0wMVQwMDowMDowMFoiLCJleHBpcmVzIjoiMjAyNy0wMS0wMVQwMDowMDowMFoifQ.WTB0uYFhSzAihbyywIze2Zz871tIm6d5r2GPgQSQYmiPl6iJjWKc4_vj_fRc2spp5hHk3Ef_tAxI_qEQXmd6Dw";

/// [`VALID`]'s claims, valid only from 2026-06-01.
const NOT_BEFORE: &str = "wsl1.eyJpZCI6ImxpY190ZXN0X25vdF9iZWZvcmUiLCJraWQiOiJ0ZXN0LTEiLCJjdXN0b21lciI6IkFjbWUgQi5WLiIsImVkaXRpb24iOiJzZWxmLWhvc3RlZCIsInNlYXRzIjoyNSwibW9kdWxlcyI6WyJ3ZWxkY3JtIiwid2VsZGRlc2siXSwic3VwcG9ydCI6InN0YW5kYXJkIiwibHRzIjp0cnVlLCJpc3N1ZWQiOiIyMDI2LTAxLTAxVDAwOjAwOjAwWiIsIm5vdEJlZm9yZSI6IjIwMjYtMDYtMDFUMDA6MDA6MDBaIiwiZXhwaXJlcyI6IjIwMjctMDEtMDFUMDA6MDA6MDBaIn0.F7MpVHULrFuoTe1TL71F0XP9uXJWmQlxf2Ze9TuiGavrP9VOh9izaRy5EBHwSkFcchJIXjctuHXS6N1O6WSvCw";

/// Every module, unlimited seats, priority support, no LTS.
const ALL_MODULES: &str = "wsl1.eyJpZCI6ImxpY190ZXN0X2FsbCIsImtpZCI6InRlc3QtMSIsImN1c3RvbWVyIjoiQWNtZSBCLlYuIiwiZWRpdGlvbiI6InNlbGYtaG9zdGVkIiwibW9kdWxlcyI6IioiLCJzdXBwb3J0IjoicHJpb3JpdHkiLCJsdHMiOmZhbHNlLCJpc3N1ZWQiOiIyMDI2LTAxLTAxVDAwOjAwOjAwWiIsIm5vdEJlZm9yZSI6IjIwMjYtMDEtMDFUMDA6MDA6MDBaIiwiZXhwaXJlcyI6IjIwMjctMDEtMDFUMDA6MDA6MDBaIn0.1SgDvcpbxCXrOPRNjUSOooV92toCbAw99WfRdfpiv0Bmr9ITI4Bx4DZDLVKR88m0fm9lL1cNXaIS9t7PwYweDg";

#[test]
fn the_test_key_is_its_seeds() {
    assert_eq!(
        public_key_of_seed(&TEST_SEED).expect("seed"),
        TEST_PUBLIC_KEY.key
    );
}

#[test]
fn a_release_build_trusts_no_test_key() {
    let release = Keyring::release();
    assert!(!release.contains(testing::TEST_KEY_ID));
    assert!(
        !crate::RELEASE_KEYS
            .iter()
            .any(|key| key.key == TEST_PUBLIC_KEY.key),
        "the test key's private half is public: never trust it in a release"
    );
    assert!(matches!(
        verify(VALID, &release),
        Err(LicenceError::UnknownKey(kid)) if kid == "test-1"
    ));
}

#[test]
fn a_valid_licence_says_what_it_licenses() {
    let licence = verify(VALID, &testing::keyring()).expect("valid");
    assert_eq!(licence.id, "lic_test_valid");
    assert_eq!(licence.kid, "test-1");
    assert_eq!(licence.customer, "Acme B.V.");
    assert_eq!(licence.edition, "self-hosted");
    assert_eq!(licence.seats, Some(25));
    assert_eq!(
        licence.modules,
        Modules::Only(vec!["weldcrm".to_owned(), "welddesk".to_owned()])
    );
    assert!(licence.modules.covers("weldcrm"));
    assert!(!licence.modules.covers("weldbooks"));
    assert_eq!(licence.support, "standard");
    assert!(licence.lts);
    assert_eq!(licence.issued, datetime!(2026-01-01 00:00 UTC));
    assert_eq!(licence.expires, datetime!(2027-01-01 00:00 UTC));
    assert_eq!(licence.read_only_at(), datetime!(2027-01-31 00:00 UTC));
    // Whitespace around a pasted token or a file's newline doesn't matter.
    assert_eq!(
        verify(&format!("  {VALID}\n"), &testing::keyring()),
        Ok(licence)
    );
}

#[test]
fn every_module_and_unlimited_seats() {
    let licence = verify(ALL_MODULES, &testing::keyring()).expect("valid");
    assert_eq!(licence.modules, Modules::All);
    assert!(licence.modules.covers("weldbooks"));
    assert_eq!(licence.modules.apps(), None);
    assert_eq!(licence.seats, None);
    assert!(!licence.lts);
}

#[test]
fn tampered_and_foreign_tokens_are_refused() {
    let keyring = testing::keyring();
    assert_eq!(verify(TAMPERED, &keyring), Err(LicenceError::BadSignature));
    assert_eq!(verify(WRONG_KEY, &keyring), Err(LicenceError::BadSignature));
    assert_eq!(
        verify(UNKNOWN_KID, &keyring),
        Err(LicenceError::UnknownKey("test-9".to_owned()))
    );
    // The same token is fine once the keyring trusts its key.
    let other = hex32("ee799c3621d973bc62c2a249a823ed942cfe8f094e835513aac7ae41dca99f19");
    assert!(verify(UNKNOWN_KID, &keyring.clone().with("test-9", other)).is_ok());
    // A refused token can still be read, for showing what it claims.
    assert_eq!(
        decode_unverified(TAMPERED).expect("readable").seats,
        Some(2500)
    );
}

#[test]
fn malformed_tokens_are_refused() {
    let keyring = testing::keyring();
    let malformed =
        |token: &str| matches!(verify(token, &keyring), Err(LicenceError::Malformed(_)));
    assert!(malformed(""));
    assert!(malformed("wsl1"));
    assert!(malformed("wsl1.abc"));
    assert!(malformed(&VALID.replacen("wsl1.", "wsl2.", 1)));
    assert!(malformed(&format!("{VALID}.extra")));
    assert!(malformed(&format!("{VALID}==")));
    assert!(malformed("wsl1.!!!.AAAA"));
    // A signature of the wrong length.
    let (head, _) = VALID.rsplit_once('.').expect("three parts");
    assert!(malformed(&format!("{head}.AAAA")));
    assert!(malformed(&"a".repeat(crate::MAX_TOKEN_BYTES + 1)));
}

#[test]
fn not_valid_before_its_start() {
    let keyring = testing::keyring();
    let early = datetime!(2026-03-01 00:00 UTC);
    assert_eq!(
        check(NOT_BEFORE, &keyring, early),
        Err(LicenceError::NotYetValid(datetime!(2026-06-01 00:00 UTC)))
    );
    let licence = verify(NOT_BEFORE, &keyring).expect("signed");
    assert_eq!(licence.status_at(early), Status::NotYetValid);
    assert_eq!(State::of(Some(&licence), early), State::Invalid);
    assert!(check(NOT_BEFORE, &keyring, datetime!(2026-06-01 00:00 UTC)).is_ok());
}

#[test]
fn valid_then_grace_then_expired() {
    let licence = verify(VALID, &testing::keyring()).expect("valid");
    let at = |now| (licence.status_at(now), licence.days_left(now));
    assert_eq!(
        at(datetime!(2026-06-01 00:00 UTC)),
        (Status::Valid, Some(214))
    );
    assert_eq!(
        at(datetime!(2026-12-31 00:00 UTC)),
        (Status::Valid, Some(1))
    );
    assert_eq!(
        at(datetime!(2026-12-31 23:59:59 UTC)),
        (Status::Valid, Some(1))
    );
    // The grace edge: from the expiry to the second before day 30 ends.
    assert_eq!(
        at(datetime!(2027-01-01 00:00 UTC)),
        (Status::Grace, Some(30))
    );
    assert_eq!(
        at(datetime!(2027-01-30 23:59:59 UTC)),
        (Status::Grace, Some(1))
    );
    assert_eq!(at(datetime!(2027-01-31 00:00 UTC)), (Status::Expired, None));
    // An expired licence still verifies: the install goes read-only, it is
    // not refused.
    assert!(check(VALID, &testing::keyring(), datetime!(2030-01-01 00:00 UTC)).is_ok());

    assert_eq!(
        State::of(None, datetime!(2026-06-01 00:00 UTC)),
        State::Community
    );
    assert_eq!(
        State::of(Some(&licence), datetime!(2027-01-15 00:00 UTC)).as_str(),
        "grace"
    );
    assert_eq!(
        State::of(Some(&licence), datetime!(2027-02-01 00:00 UTC)).as_str(),
        "expired"
    );
}

/// The Rust encoder writes the same bytes Node did: a licence re-signed here
/// is the vector exactly (Ed25519 signatures are deterministic).
#[test]
fn signing_here_reproduces_the_vectors() {
    for vector in [VALID, NOT_BEFORE, ALL_MODULES] {
        let licence = decode_unverified(vector).expect("readable");
        assert_eq!(sign_with_seed(&licence, &TEST_SEED).as_deref(), Ok(vector));
    }
}

#[test]
fn field_rules() {
    let good = testing::licence(datetime!(2027-01-01 00:00 UTC));
    assert!(good.validate().is_ok());
    let broken = [
        crate::Licence {
            seats: Some(0),
            ..good.clone()
        },
        crate::Licence {
            modules: Modules::Only(Vec::new()),
            ..good.clone()
        },
        crate::Licence {
            modules: Modules::Only(vec!["WeldCRM".to_owned()]),
            ..good.clone()
        },
        crate::Licence {
            customer: "  ".to_owned(),
            ..good.clone()
        },
        crate::Licence {
            expires: good.not_before,
            ..good.clone()
        },
    ];
    for licence in broken {
        assert!(
            matches!(testing::try_sign(&licence), Err(LicenceError::Malformed(_))),
            "{licence:?}"
        );
    }
    // `"*"` is the only string `modules` takes.
    let json = serde_json::to_string(&good)
        .expect("json")
        .replace(r#"["weldcrm","welddesk"]"#, r#""weldcrm""#);
    assert!(serde_json::from_str::<crate::Licence>(&json).is_err());
}

#[test]
fn keys_are_written_in_hex() {
    const KEY: PublicKey = PublicKey::hex(
        "k",
        "000102030405060708090A0B0C0D0E0F101112131415161718191a1b1c1d1e1f",
    );
    assert_eq!(KEY.key[0], 0);
    assert_eq!(KEY.key[10], 10);
    assert_eq!(KEY.key[31], 31);
}

#[test]
fn errors_read_plainly() {
    assert!(
        LicenceError::UnknownKey("x".to_owned())
            .to_string()
            .contains("doesn't trust")
    );
    assert_eq!(
        LicenceError::NotYetValid(datetime!(2026-06-01 00:00 UTC)).to_string(),
        "the licence is not valid before 2026-06-01T00:00:00Z"
    );
}
