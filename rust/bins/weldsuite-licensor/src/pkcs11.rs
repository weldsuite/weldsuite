//! The licence key on a hardware token, through its PKCS #11 library
//! (`CKM_EDDSA` on a `CKK_EC_EDWARDS` key pair). The private half never
//! leaves the token: it signs there, after the PIN (or the token's own PIN
//! pad).
//!
//! Tokens that sign Ed25519 this way include a `YubiKey` 5 from firmware 5.7
//! (Yubico's `libykcs11`), a Nitrokey HSM 2 or `SmartCard-HSM` (`OpenSC`'s
//! `opensc-pkcs11`) and, for a dry run, `SoftHSM` v2.

use std::path::Path;

use cryptoki::context::{CInitializeArgs, CInitializeFlags, Pkcs11};
use cryptoki::mechanism::Mechanism;
use cryptoki::mechanism::eddsa::{EddsaParams, EddsaSignatureScheme};
use cryptoki::object::{Attribute, AttributeType, KeyType, ObjectClass, ObjectHandle};
use cryptoki::session::{Session, UserType};
use cryptoki::slot::Slot;
use cryptoki::types::AuthPin;

use crate::Signer;

/// Which token and key: `--pkcs11-module`, `--token-label`, `--key-label`
/// or `--key-id`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct Pkcs11Options {
    pub(crate) module: String,
    pub(crate) token_label: Option<String>,
    pub(crate) key_label: Option<String>,
    /// `CKA_ID`, as hex.
    pub(crate) key_id: Option<String>,
}

pub(crate) struct Pkcs11Key {
    session: Session,
    private: ObjectHandle,
    public: [u8; 32],
}

fn failed(what: &str) -> impl Fn(cryptoki::error::Error) -> String + '_ {
    move |error| format!("{what}: {error}")
}

impl Pkcs11Key {
    /// Opens the token, logs in and finds the key pair. `pin`: the user PIN;
    /// `None` uses the token's protected authentication path (a PIN pad).
    pub(crate) fn open(options: &Pkcs11Options, pin: Option<&str>) -> Result<Self, String> {
        let pkcs11 = Pkcs11::new(Path::new(&options.module))
            .map_err(|error| format!("cannot load {}: {error}", options.module))?;
        pkcs11
            .initialize(CInitializeArgs::new(CInitializeFlags::OS_LOCKING_OK))
            .map_err(failed("C_Initialize"))?;
        let slot = choose_slot(&pkcs11, options.token_label.as_deref())?;
        let info = pkcs11
            .get_token_info(slot)
            .map_err(failed("C_GetTokenInfo"))?;
        let session = pkcs11
            .open_ro_session(slot)
            .map_err(failed("C_OpenSession"))?;
        match pin {
            Some(pin) => session
                .login(UserType::User, Some(&AuthPin::from(pin.to_owned())))
                .map_err(failed("C_Login"))?,
            None if info.protected_authentication_path() => session
                .login(UserType::User, None)
                .map_err(failed("C_Login (on the token's PIN pad)"))?,
            None => {
                return Err(format!(
                    "{} needs its PIN: set {}",
                    info.label().trim(),
                    crate::PIN_ENV
                ));
            }
        }
        let mut template = vec![
            Attribute::Class(ObjectClass::PRIVATE_KEY),
            Attribute::KeyType(KeyType::EC_EDWARDS),
        ];
        if let Some(label) = &options.key_label {
            template.push(Attribute::Label(label.as_bytes().to_vec()));
        }
        let wanted_id = options
            .key_id
            .as_deref()
            .map(|id| hex::decode(id).map_err(|_| format!("--key-id {id:?} is not hex")))
            .transpose()?;
        if let Some(id) = &wanted_id {
            template.push(Attribute::Id(id.clone()));
        }
        let private = only_one(
            session
                .find_objects(&template)
                .map_err(failed("C_FindObjects"))?
                .as_slice(),
            "Ed25519 private key with that label or id",
        )?;
        // The public half by the private key's CKA_ID: tokens label the two
        // differently (a YubiKey: "Private key for …", "Public key for …").
        let id = match wanted_id {
            Some(id) => Some(id),
            None => session
                .get_attributes(private, &[AttributeType::Id])
                .map_err(failed("C_GetAttributeValue"))?
                .into_iter()
                .find_map(|attribute| match attribute {
                    Attribute::Id(id) if !id.is_empty() => Some(id),
                    _ => None,
                }),
        };
        let mut template = vec![
            Attribute::Class(ObjectClass::PUBLIC_KEY),
            Attribute::KeyType(KeyType::EC_EDWARDS),
        ];
        match (id, &options.key_label) {
            (Some(id), _) => template.push(Attribute::Id(id)),
            (None, Some(label)) => template.push(Attribute::Label(label.as_bytes().to_vec())),
            (None, None) => {}
        }
        let public_handle = only_one(
            session
                .find_objects(&template)
                .map_err(failed("C_FindObjects"))?
                .as_slice(),
            "Ed25519 public key beside that private key",
        )?;
        let point = session
            .get_attributes(public_handle, &[AttributeType::EcPoint])
            .map_err(failed("C_GetAttributeValue"))?
            .into_iter()
            .find_map(|attribute| match attribute {
                Attribute::EcPoint(point) => Some(point),
                _ => None,
            })
            .ok_or("the public key has no CKA_EC_POINT")?;
        Ok(Self {
            session,
            private,
            public: ed25519_point(&point)?,
        })
    }
}

impl Signer for Pkcs11Key {
    fn public_key(&self) -> [u8; 32] {
        self.public
    }

    fn sign(&self, message: &[u8]) -> Result<[u8; 64], String> {
        let mechanism = Mechanism::Eddsa(EddsaParams::new(EddsaSignatureScheme::Pure));
        let signature = self
            .session
            .sign(&mechanism, self.private, message)
            .map_err(failed("C_Sign (CKM_EDDSA)"))?;
        <[u8; 64]>::try_from(signature.as_slice())
            .map_err(|_| format!("the token returned a {}-byte signature", signature.len()))
    }
}

/// The slot whose token is labelled `label`, or the only token present.
fn choose_slot(pkcs11: &Pkcs11, label: Option<&str>) -> Result<Slot, String> {
    let slots = pkcs11
        .get_slots_with_token()
        .map_err(failed("C_GetSlotList"))?;
    let mut labelled = Vec::new();
    for slot in slots {
        let info = pkcs11
            .get_token_info(slot)
            .map_err(failed("C_GetTokenInfo"))?;
        labelled.push((slot, info.label().trim().to_owned()));
    }
    let names = || {
        labelled
            .iter()
            .map(|(_, name)| format!("{name:?}"))
            .collect::<Vec<_>>()
            .join(", ")
    };
    match label {
        Some(label) => labelled
            .iter()
            .find(|(_, name)| name == label)
            .map(|(slot, _)| *slot)
            .ok_or_else(|| format!("no token labelled {label:?} (present: {})", names())),
        None => match labelled.as_slice() {
            [(slot, _)] => Ok(*slot),
            [] => Err("no token is present".to_owned()),
            _ => Err(format!(
                "more than one token is present ({}): name one with --token-label",
                names()
            )),
        },
    }
}

fn only_one(found: &[ObjectHandle], what: &str) -> Result<ObjectHandle, String> {
    match found {
        [one] => Ok(*one),
        [] => Err(format!("the token has no {what}")),
        _ => Err(format!(
            "the token has {} of: {what}; name it with --key-id",
            found.len()
        )),
    }
}

/// `CKA_EC_POINT` of an Ed25519 key: the 32 bytes, DER-wrapped as an OCTET
/// STRING (PKCS #11 3.0) or bare, as some tokens return them.
pub(crate) fn ed25519_point(point: &[u8]) -> Result<[u8; 32], String> {
    let raw = match point {
        [0x04, 0x20, rest @ ..] if rest.len() == 32 => rest,
        bare if bare.len() == 32 => bare,
        _ => {
            return Err(format!(
                "CKA_EC_POINT is {} bytes, not an Ed25519 public key",
                point.len()
            ));
        }
    };
    <[u8; 32]>::try_from(raw).map_err(|_| "not an Ed25519 public key".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ec_points_come_wrapped_or_bare() {
        let key = [7_u8; 32];
        let mut wrapped = vec![0x04, 0x20];
        wrapped.extend_from_slice(&key);
        assert_eq!(ed25519_point(&wrapped), Ok(key));
        assert_eq!(ed25519_point(&key), Ok(key));
        assert!(ed25519_point(&[0x04, 0x41, 1, 2]).is_err());
        assert!(ed25519_point(&[]).is_err());
    }

    #[test]
    fn a_missing_library_says_which() {
        let error = Pkcs11Key::open(
            &Pkcs11Options {
                module: "/nonexistent/libnothing.so".to_owned(),
                key_label: Some("licence".to_owned()),
                ..Pkcs11Options::default()
            },
            None,
        )
        .err()
        .expect("no such library");
        assert!(
            error.starts_with("cannot load /nonexistent/libnothing.so"),
            "{error}"
        );
    }
}
