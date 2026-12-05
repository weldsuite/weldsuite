//! `weldsuite-licensor`: issues and inspects WeldSuite licences (ADR
//! OPS-028). Run by WeldSuite on the machine the licence key's hardware
//! token is plugged into; it is not part of the image, and an install never
//! needs it.
//!
//! - `issue` signs a licence on the token (PKCS #11, `CKM_EDDSA`) and prints
//!   the `wsl1.` token. It checks the token against the key it was signed
//!   with before printing it.
//! - `inspect` shows what a token says and whether a key this build trusts
//!   (or one passed with `--trust`) signed it.
//! - `pubkey` prints the key's public half as the line that goes into
//!   `rust/crates/licence/src/keys.rs`: how a new key becomes trusted.
//!
//! `--key-file` signs with a raw seed instead of a token, for tests and a
//! dry run of the flow only. It refuses a key id this build trusts, so a
//! production licence can't come from a file.

mod pkcs11;

use std::io::Read as _;
use std::process::ExitCode;

use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;
use time::macros::format_description;
use weldsuite_licence::{Keyring, Licence, LicenceError, Modules, State};

use crate::pkcs11::{Pkcs11Key, Pkcs11Options};

const USAGE: &str = "\
usage: weldsuite-licensor <command> [options]

commands:
  issue     sign a licence and print the token
  inspect   show what a token says and whether a trusted key signed it
  pubkey    print the signing key's public half, as the line for
            rust/crates/licence/src/keys.rs

issue --kid <id> --customer <name> --expires <date> [options] <signer>
  --seats <n>             active members across the install (default: unlimited)
  --modules <list>        * (default), or app codes: weldcrm,welddesk
  --support <tier>        default: standard
  --lts                   entitled to the lts release channel
  --not-before <date>     default: now
  --edition <name>        default: self-hosted
  --id <id>               default: a new lic_… id
  A date is 2028-01-01 (midnight UTC) or an RFC 3339 time.

inspect <token> | --file <path> | -   (- reads standard input)
  --trust <kid>=<hex>     also trust this public key (repeatable)
  --json                  print JSON

pubkey --kid <id> <signer>

signer (one of):
  --pkcs11-module <path>  the token's PKCS #11 library, or WELDSUITE_LICENSOR_PKCS11_MODULE
                          (libykcs11, opensc-pkcs11, libsofthsm2), with
    --key-label <label>   the Ed25519 key's label (CKA_LABEL), or
    --key-id <hex>        its CKA_ID
    --token-label <label> which token (default: the only one present)
                          The PIN comes from WELDSUITE_LICENSOR_PIN, or the
                          token's own PIN pad.
  --key-file <path>       TESTS ONLY: a 32-byte Ed25519 seed as 64 hex
                          characters; refused for a key id this build trusts";

/// The token's user PIN.
pub(crate) const PIN_ENV: &str = "WELDSUITE_LICENSOR_PIN";
const MODULE_ENV: &str = "WELDSUITE_LICENSOR_PKCS11_MODULE";

/// A key that signs licences.
pub(crate) trait Signer {
    fn public_key(&self) -> [u8; 32];
    fn sign(&self, message: &[u8]) -> Result<[u8; 64], String>;
}

/// `--key-file`: a raw seed, for tests.
struct FileKey {
    pair: aws_lc_rs::signature::Ed25519KeyPair,
    public: [u8; 32],
}

impl FileKey {
    fn from_hex(text: &str) -> Result<Self, String> {
        use aws_lc_rs::signature::KeyPair as _;
        let seed = parse_key(text.trim()).map_err(|why| format!("--key-file: {why}"))?;
        let pair = aws_lc_rs::signature::Ed25519KeyPair::from_seed_unchecked(&seed)
            .map_err(|_| "--key-file: not an Ed25519 seed".to_owned())?;
        let public = <[u8; 32]>::try_from(pair.public_key().as_ref())
            .map_err(|_| "--key-file: not an Ed25519 key".to_owned())?;
        Ok(Self { pair, public })
    }
}

impl Signer for FileKey {
    fn public_key(&self) -> [u8; 32] {
        self.public
    }

    fn sign(&self, message: &[u8]) -> Result<[u8; 64], String> {
        <[u8; 64]>::try_from(self.pair.sign(message).as_ref())
            .map_err(|_| "not an Ed25519 signature".to_owned())
    }
}

/// 32 bytes as 64 hex characters.
fn parse_key(text: &str) -> Result<[u8; 32], String> {
    let bytes = hex::decode(text).map_err(|_| "not hex".to_owned())?;
    <[u8; 32]>::try_from(bytes.as_slice()).map_err(|_| format!("{} bytes, not 32", bytes.len()))
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum SignerChoice {
    Pkcs11(Pkcs11Options),
    File(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum TokenSource {
    Argument(String),
    File(String),
    Stdin,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Command {
    Issue {
        licence: Licence,
        signer: SignerChoice,
    },
    Inspect {
        token: TokenSource,
        trust: Vec<(String, [u8; 32])>,
        json: bool,
    },
    Pubkey {
        kid: String,
        signer: SignerChoice,
    },
}

/// The flags that choose the signer.
const SIGNER: [&str; 5] = [
    "--pkcs11-module",
    "--key-label",
    "--key-id",
    "--token-label",
    "--key-file",
];

/// `2028-01-01` (midnight UTC) or an RFC 3339 time.
fn parse_time(flag: &str, text: &str) -> Result<OffsetDateTime, String> {
    if let Ok(at) = OffsetDateTime::parse(text, &Rfc3339) {
        return Ok(at.to_offset(time::UtcOffset::UTC));
    }
    time::Date::parse(text, format_description!("[year]-[month]-[day]"))
        .map(|day| day.midnight().assume_utc())
        .map_err(|_| format!("{flag} {text:?}: a date (2028-01-01) or an RFC 3339 time"))
}

/// A new licence id: `lic_` and 20 random hex characters.
fn new_id() -> Result<String, String> {
    let mut bytes = [0_u8; 10];
    aws_lc_rs::rand::fill(&mut bytes).map_err(|_| "no randomness".to_owned())?;
    Ok(format!("lic_{}", hex::encode(bytes)))
}

#[allow(
    clippy::too_many_lines,
    reason = "one flat parser for the three commands' flags"
)]
fn parse(args: &[String], env: &dyn Fn(&str) -> Option<String>) -> Result<Command, String> {
    let Some((command, rest)) = args.split_first() else {
        return Err("name a command".to_owned());
    };
    let mut flags: Vec<(String, Option<String>)> = Vec::new();
    let mut positional = Vec::new();
    let mut iter = rest.iter();
    while let Some(arg) = iter.next() {
        match arg.as_str() {
            "--lts" | "--json" => flags.push((arg.clone(), None)),
            "-" => positional.push(arg.clone()),
            flag if flag.starts_with("--") => {
                let value = iter.next().ok_or_else(|| format!("{flag} needs a value"))?;
                flags.push((flag.to_owned(), Some(value.clone())));
            }
            _ => positional.push(arg.clone()),
        }
    }
    let one = |name: &str| -> Option<String> {
        flags
            .iter()
            .rev()
            .find(|(flag, _)| flag == name)
            .and_then(|(_, value)| value.clone())
    };
    let has = |name: &str| flags.iter().any(|(flag, _)| flag == name);
    let allowed = |names: &[&str]| -> Result<(), String> {
        match flags
            .iter()
            .find(|(flag, _)| !names.contains(&flag.as_str()))
        {
            Some((flag, _)) => Err(format!("{command} doesn't take {flag}")),
            None => Ok(()),
        }
    };
    let signer = || -> Result<SignerChoice, String> {
        match (
            one("--key-file"),
            one("--pkcs11-module").or_else(|| env(MODULE_ENV)),
        ) {
            (Some(_), Some(_)) if has("--pkcs11-module") => {
                Err("pass --key-file or --pkcs11-module, not both".to_owned())
            }
            (Some(path), _) => Ok(SignerChoice::File(path)),
            (None, Some(module)) => {
                let options = Pkcs11Options {
                    module,
                    token_label: one("--token-label"),
                    key_label: one("--key-label"),
                    key_id: one("--key-id"),
                };
                if options.key_label.is_none() && options.key_id.is_none() {
                    return Err("name the key: --key-label or --key-id".to_owned());
                }
                Ok(SignerChoice::Pkcs11(options))
            }
            (None, None) => Err(format!(
                "no signer: --pkcs11-module (or {MODULE_ENV}) with --key-label, or --key-file for a test"
            )),
        }
    };
    match command.as_str() {
        "issue" => {
            let mut names = vec![
                "--kid",
                "--customer",
                "--expires",
                "--seats",
                "--modules",
                "--support",
                "--lts",
                "--not-before",
                "--edition",
                "--id",
            ];
            names.extend(SIGNER);
            allowed(&names)?;
            if let Some(extra) = positional.first() {
                return Err(format!("issue takes no {extra:?}"));
            }
            let required = |name: &str| one(name).ok_or_else(|| format!("issue needs {name}"));
            let now = OffsetDateTime::now_utc();
            let now = now.replace_nanosecond(0).unwrap_or(now);
            let modules = match one("--modules").as_deref().map(str::trim) {
                None | Some("*") => Modules::All,
                Some(list) => Modules::Only(
                    list.split(',')
                        .map(|app| app.trim().to_owned())
                        .filter(|app| !app.is_empty())
                        .collect(),
                ),
            };
            let seats = one("--seats")
                .map(|n| {
                    n.parse::<u32>()
                        .map_err(|_| format!("--seats {n:?}: a whole number"))
                })
                .transpose()?;
            let licence = Licence {
                id: match one("--id") {
                    Some(id) => id,
                    None => new_id()?,
                },
                kid: required("--kid")?,
                customer: required("--customer")?,
                edition: one("--edition").unwrap_or_else(|| "self-hosted".to_owned()),
                seats,
                modules,
                support: one("--support").unwrap_or_else(|| "standard".to_owned()),
                lts: has("--lts"),
                issued: now,
                not_before: match one("--not-before") {
                    Some(at) => parse_time("--not-before", &at)?,
                    None => now,
                },
                expires: parse_time("--expires", &required("--expires")?)?,
            };
            licence.validate().map_err(|error| error.to_string())?;
            Ok(Command::Issue {
                licence,
                signer: signer()?,
            })
        }
        "inspect" => {
            allowed(&["--file", "--trust", "--json"])?;
            let token = match (one("--file"), positional.as_slice()) {
                (Some(path), []) => TokenSource::File(path),
                (None, [dash]) if dash == "-" => TokenSource::Stdin,
                (None, [token]) => TokenSource::Argument(token.clone()),
                (None, []) => return Err("inspect needs a token, --file or -".to_owned()),
                _ => return Err("inspect takes one token".to_owned()),
            };
            let trust = flags
                .iter()
                .filter(|(flag, _)| flag == "--trust")
                .filter_map(|(_, value)| value.as_deref())
                .map(|pair| {
                    let (kid, key) = pair
                        .split_once('=')
                        .ok_or_else(|| format!("--trust {pair:?}: <kid>=<64 hex>"))?;
                    let key =
                        parse_key(key.trim()).map_err(|why| format!("--trust {kid}: {why}"))?;
                    Ok((kid.trim().to_owned(), key))
                })
                .collect::<Result<Vec<_>, String>>()?;
            Ok(Command::Inspect {
                token,
                trust,
                json: has("--json"),
            })
        }
        "pubkey" => {
            let mut names = vec!["--kid"];
            names.extend(SIGNER);
            allowed(&names)?;
            Ok(Command::Pubkey {
                kid: one("--kid").ok_or("pubkey needs --kid (the id the key will have)")?,
                signer: signer()?,
            })
        }
        other => Err(format!("unknown command {other:?}")),
    }
}

fn open_signer(
    choice: &SignerChoice,
    kid: &str,
    trusted: &Keyring,
    read_file: &dyn Fn(&str) -> Result<String, String>,
    pin: Option<&str>,
) -> Result<Box<dyn Signer>, String> {
    match choice {
        SignerChoice::File(path) => {
            if trusted.contains(kid) {
                return Err(format!(
                    "{kid:?} is a key this build trusts: its licences are signed on the hardware \
                     token, never from a file"
                ));
            }
            Ok(Box::new(FileKey::from_hex(&read_file(path)?)?))
        }
        SignerChoice::Pkcs11(options) => Ok(Box::new(Pkcs11Key::open(options, pin)?)),
    }
}

/// Signs `licence` and checks the token against the signer's public key,
/// and against this build's key of the same id, if it has one.
fn issue(licence: &Licence, signer: &dyn Signer, trusted: &Keyring) -> Result<String, String> {
    licence.validate().map_err(|error| error.to_string())?;
    let payload = licence.encode_payload();
    let signature = signer.sign(&weldsuite_licence::signing_input(&payload))?;
    let token = weldsuite_licence::assemble(&payload, &signature);
    let own = Keyring::from_keys(&[]).with(licence.kid.clone(), signer.public_key());
    weldsuite_licence::verify(&token, &own).map_err(|error| {
        format!("the token doesn't verify with the key that signed it: {error}")
    })?;
    if trusted.contains(&licence.kid) {
        weldsuite_licence::verify(&token, trusted).map_err(|_| {
            format!(
                "this key is not the one this build trusts as {:?}: check --kid and the key",
                licence.kid
            )
        })?;
    }
    Ok(token)
}

/// The line for `rust/crates/licence/src/keys.rs`.
fn keys_line(kid: &str, key: &[u8; 32]) -> String {
    format!("    PublicKey::hex({kid:?}, \"{}\"),", hex::encode(key))
}

/// What `inspect` prints: the claims, who signed it and where it stands.
fn inspect(
    token: &str,
    keyring: &Keyring,
    now: OffsetDateTime,
    json: bool,
) -> Result<String, String> {
    let claims = weldsuite_licence::decode_unverified(token).map_err(|error| error.to_string())?;
    let verdict = weldsuite_licence::verify(token, keyring);
    let (signature, state) = match &verdict {
        Ok(_) => (
            format!("valid, by trusted key {:?}", claims.kid),
            State::of(Some(&claims), now),
        ),
        Err(LicenceError::UnknownKey(kid)) => (
            format!("not checked: key {kid:?} is not trusted (pass --trust {kid}=<hex>)"),
            State::Invalid,
        ),
        Err(error) => (error.to_string(), State::Invalid),
    };
    if json {
        let mut body = serde_json::to_value(&claims).map_err(|error| error.to_string())?;
        body["signatureValid"] = serde_json::json!(verdict.is_ok());
        body["state"] = serde_json::json!(state.as_str());
        body["daysLeft"] = serde_json::json!(claims.days_left(now));
        return serde_json::to_string_pretty(&body).map_err(|error| error.to_string());
    }
    let modules = match &claims.modules {
        Modules::All => "every module".to_owned(),
        Modules::Only(apps) => apps.join(", "),
    };
    let lines = [
        ("Licence", claims.id.clone()),
        ("Customer", claims.customer.clone()),
        ("Edition", claims.edition.clone()),
        (
            "Seats",
            claims
                .seats
                .map_or_else(|| "unlimited".to_owned(), |n| n.to_string()),
        ),
        ("Modules", modules),
        ("Support", claims.support.clone()),
        ("LTS", if claims.lts { "yes" } else { "no" }.to_owned()),
        ("Issued", weldsuite_licence::format_time(claims.issued)),
        (
            "Valid from",
            weldsuite_licence::format_time(claims.not_before),
        ),
        ("Expires", weldsuite_licence::format_time(claims.expires)),
        (
            "Read-only from",
            weldsuite_licence::format_time(claims.read_only_at()),
        ),
        ("Key", claims.kid.clone()),
        ("Signature", signature),
        ("State now", state.as_str().to_owned()),
    ];
    Ok(lines
        .iter()
        .map(|(name, value)| {
            let label = format!("{name}:");
            format!("{label:<16}{value}")
        })
        .collect::<Vec<_>>()
        .join("\n"))
}

fn read_file(path: &str) -> Result<String, String> {
    std::fs::read_to_string(path).map_err(|error| format!("cannot read {path}: {error}"))
}

fn run(args: &[String]) -> Result<String, (u8, String)> {
    let env = |name: &str| std::env::var(name).ok().filter(|value| !value.is_empty());
    let command = parse(args, &env).map_err(|why| (2, format!("{why}\n\n{USAGE}")))?;
    let trusted = Keyring::release();
    let failed = |why: String| (1, why);
    match command {
        Command::Issue { licence, signer } => {
            let signer = open_signer(
                &signer,
                &licence.kid,
                &trusted,
                &read_file,
                env(PIN_ENV).as_deref(),
            )
            .map_err(failed)?;
            issue(&licence, signer.as_ref(), &trusted).map_err(failed)
        }
        Command::Inspect { token, trust, json } => {
            let token = match token {
                TokenSource::Argument(token) => token,
                TokenSource::File(path) => read_file(&path).map_err(failed)?,
                TokenSource::Stdin => {
                    let mut text = String::new();
                    std::io::stdin()
                        .read_to_string(&mut text)
                        .map_err(|error| failed(format!("cannot read standard input: {error}")))?;
                    text
                }
            };
            let keyring = trust
                .into_iter()
                .fold(trusted, |keyring, (kid, key)| keyring.with(kid, key));
            inspect(token.trim(), &keyring, OffsetDateTime::now_utc(), json).map_err(failed)
        }
        Command::Pubkey { kid, signer } => {
            let signer = open_signer(
                &signer,
                &kid,
                &Keyring::from_keys(&[]),
                &read_file,
                env(PIN_ENV).as_deref(),
            )
            .map_err(failed)?;
            Ok(keys_line(&kid, &signer.public_key()))
        }
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if matches!(
        args.first().map(String::as_str),
        None | Some("help" | "--help" | "-h")
    ) {
        println!("{USAGE}");
        return if args.is_empty() {
            ExitCode::from(2)
        } else {
            ExitCode::SUCCESS
        };
    }
    match run(&args) {
        Ok(out) => {
            println!("{out}");
            ExitCode::SUCCESS
        }
        Err((code, why)) => {
            eprintln!("weldsuite-licensor: {why}");
            ExitCode::from(code)
        }
    }
}

#[cfg(test)]
mod tests {
    use time::macros::datetime;
    use weldsuite_licence::testing;

    use super::*;

    fn args(line: &str) -> Vec<String> {
        line.split_whitespace().map(str::to_owned).collect()
    }

    fn no_env(_: &str) -> Option<String> {
        None
    }

    const SEED_HEX: &str = "c915f4544269be0d0ed65975abbba1cd7a17abb437097c19b6cb92101a28f62c";

    #[test]
    fn issue_reads_its_flags() {
        let command = parse(
            &args(
                "issue --kid test-1 --customer Acme --expires 2028-01-01 --seats 25 \
                 --modules weldcrm,welddesk --lts --not-before 2027-01-01T12:00:00Z --id lic_1 \
                 --key-file seed.hex",
            ),
            &no_env,
        )
        .expect("parses");
        let Command::Issue { licence, signer } = command else {
            panic!("not issue: {command:?}");
        };
        assert_eq!(signer, SignerChoice::File("seed.hex".to_owned()));
        assert_eq!(licence.id, "lic_1");
        assert_eq!(licence.seats, Some(25));
        assert_eq!(
            licence.modules,
            Modules::Only(vec!["weldcrm".to_owned(), "welddesk".to_owned()])
        );
        assert!(licence.lts);
        assert_eq!(licence.support, "standard");
        assert_eq!(licence.edition, "self-hosted");
        assert_eq!(licence.not_before, datetime!(2027-01-01 12:00 UTC));
        assert_eq!(licence.expires, datetime!(2028-01-01 00:00 UTC));
    }

    #[test]
    fn issue_refuses_what_a_licence_cannot_say() {
        for (line, why) in [
            (
                "issue --customer A --expires 2028-01-01 --key-file k",
                "needs --kid",
            ),
            (
                "issue --kid k --customer A --expires soon --key-file k",
                "--expires \"soon\"",
            ),
            (
                "issue --kid k --customer A --expires 2028-01-01 --seats 0 --key-file k",
                "seats",
            ),
            (
                "issue --kid k --customer A --expires 2028-01-01 --modules WeldCRM --key-file k",
                "app code",
            ),
            (
                "issue --kid k --customer A --expires 2028-01-01",
                "no signer",
            ),
            (
                "issue --kid k --customer A --expires 2028-01-01 --pkcs11-module /lib.so",
                "name the key",
            ),
            (
                "issue --kid k --customer A --expires 2028-01-01 --key-file k --json",
                "doesn't take --json",
            ),
            ("pubkey --key-file k", "needs --kid"),
            ("inspect", "needs a token"),
            ("sign", "unknown command"),
        ] {
            let error = parse(&args(line), &no_env).expect_err(line);
            assert!(error.contains(why), "{line}: {error}");
        }
    }

    #[test]
    fn the_module_can_come_from_the_environment() {
        let env = |name: &str| (name == MODULE_ENV).then(|| "/usr/lib/libykcs11.so".to_owned());
        let command = parse(
            &args("pubkey --kid weldsuite-2027-1 --key-label licence"),
            &env,
        )
        .expect("parses");
        assert_eq!(
            command,
            Command::Pubkey {
                kid: "weldsuite-2027-1".to_owned(),
                signer: SignerChoice::Pkcs11(Pkcs11Options {
                    module: "/usr/lib/libykcs11.so".to_owned(),
                    key_label: Some("licence".to_owned()),
                    ..Pkcs11Options::default()
                }),
            }
        );
    }

    #[test]
    fn a_file_key_issues_what_the_server_accepts() {
        let key = FileKey::from_hex(SEED_HEX).expect("seed");
        assert_eq!(key.public_key(), testing::TEST_PUBLIC_KEY.key);
        let licence = testing::licence(datetime!(2027-01-01 00:00 UTC));
        let token = issue(&licence, &key, &Keyring::release()).expect("signs");
        // What `weldsuite licence apply` and `serve` check.
        assert_eq!(
            weldsuite_licence::verify(&token, &testing::keyring()),
            Ok(licence.clone())
        );
        assert_eq!(token, testing::sign(&licence), "Ed25519 is deterministic");
    }

    #[test]
    fn a_trusted_key_id_is_never_signed_from_a_file() {
        let trusted = testing::keyring();
        let read = |_: &str| Ok(SEED_HEX.to_owned());
        let error = open_signer(
            &SignerChoice::File("seed.hex".to_owned()),
            testing::TEST_KEY_ID,
            &trusted,
            &read,
            None,
        )
        .err()
        .expect("refused");
        assert!(error.contains("hardware token"), "{error}");
    }

    #[test]
    fn a_key_that_is_not_the_trusted_one_is_caught() {
        // Another seed, claiming the trusted key's id.
        let other = FileKey::from_hex(&"11".repeat(32)).expect("seed");
        let licence = testing::licence(datetime!(2027-01-01 00:00 UTC));
        let error = issue(&licence, &other, &testing::keyring()).expect_err("caught");
        assert!(error.contains("not the one this build trusts"), "{error}");
    }

    #[test]
    fn pubkey_prints_the_keys_rs_line() {
        assert_eq!(
            keys_line("weldsuite-2027-1", &testing::TEST_PUBLIC_KEY.key),
            "    PublicKey::hex(\"weldsuite-2027-1\", \
             \"3aeaf57593745b0590640df421af007d0913d8ed61c1180497766e4057c09a69\"),"
        );
    }

    #[test]
    fn inspect_says_who_signed_it() {
        let token = testing::sign(&testing::licence(datetime!(2027-01-01 00:00 UTC)));
        let now = datetime!(2026-12-22 00:00 UTC);
        let shown = inspect(&token, &testing::keyring(), now, false).expect("shown");
        assert!(shown.contains("Customer:       Acme B.V."), "{shown}");
        assert!(
            shown.contains("Signature:      valid, by trusted key \"test-1\""),
            "{shown}"
        );
        assert!(shown.contains("State now:      valid"), "{shown}");
        let untrusted = inspect(&token, &Keyring::release(), now, false).expect("shown");
        assert!(
            untrusted.contains("not checked: key \"test-1\""),
            "{untrusted}"
        );
        assert!(untrusted.contains("State now:      invalid"), "{untrusted}");
        let json: serde_json::Value =
            serde_json::from_str(&inspect(&token, &testing::keyring(), now, true).expect("json"))
                .expect("parses");
        assert_eq!(json["signatureValid"], true);
        assert_eq!(json["daysLeft"], 10);
        assert_eq!(json["seats"], 25);
    }

    #[test]
    fn inspect_parses_trusted_keys() {
        let command = parse(
            &args(&format!(
                "inspect wsl1.a.b --trust test-1={}",
                hex::encode(testing::TEST_PUBLIC_KEY.key)
            )),
            &no_env,
        )
        .expect("parses");
        assert_eq!(
            command,
            Command::Inspect {
                token: TokenSource::Argument("wsl1.a.b".to_owned()),
                trust: vec![("test-1".to_owned(), testing::TEST_PUBLIC_KEY.key)],
                json: false,
            }
        );
        assert!(parse(&args("inspect x --trust test-1=zz"), &no_env).is_err());
        assert_eq!(
            parse(&args("inspect -"), &no_env),
            Ok(Command::Inspect {
                token: TokenSource::Stdin,
                trust: Vec::new(),
                json: false,
            })
        );
    }
}
