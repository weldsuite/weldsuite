//! Which fields of a `domains` row a workspace writes itself, on every
//! surface that takes them: WeldHost (`/api/domains`), the public API
//! (`/v1/domains`) and WeldConnect's record steps.
//!
//! A domain's name, who registered it and what the registrar or the DNS check
//! said come from the flows that establish them: checkout, transfer, the
//! ownership record, the registrar's sync. A body that carries them (a client
//! sending back what it read) has them left out ([`keep_own_fields`]); a new
//! name for an existing row is refused.

use serde_json::{Map, Value};
use weldsuite_kit::ApiError;

/// Registrars WeldSuite operates; customers see `WeldSuite` instead.
pub const MANAGED_REGISTRARS: [&str; 4] =
    ["realtimeregister", "cloudflare", "WeldHost", "WeldSuite"];

/// Whether WeldSuite operates the registrar; a row without one counts as ours.
pub fn is_managed_registrar(registrar: Option<&str>) -> bool {
    registrar.is_none_or(|name| {
        let name = name.trim();
        name.is_empty()
            || MANAGED_REGISTRARS
                .iter()
                .any(|managed| managed.eq_ignore_ascii_case(name))
    })
}

/// Set by the registrar, the ownership check and the checkout only.
const SERVER_FIELDS: [&str; 9] = [
    "externalRegistrarId",
    "registrarSyncedAt",
    "registrationStatus",
    "rtrProcessId",
    "rtrRegistrantHandle",
    "nameserverVerified",
    "nameserverVerificationPending",
    "nameserverVerificationToken",
    "deletedAt",
];

/// The registrar's too, once the domain is registered through WeldSuite. A
/// workspace keeps them by hand for a domain it has elsewhere.
const REGISTRAR_FIELDS: [&str; 7] = [
    "registrar",
    "registrarStatus",
    "registeredAt",
    "expiresAt",
    "renewedAt",
    "authCode",
    "authCodeExpiresAt",
];

/// The metadata the checkout, the registration and the renewals keep.
const SERVER_METADATA: [&str; 4] = ["checkout", "registration", "renewal", "rtr"];

fn is_server_metadata(key: &str) -> bool {
    key == "paidAt" || SERVER_METADATA.iter().any(|prefix| key.starts_with(prefix))
}

/// The body names another domain than the row's.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Renamed;

/// The refusal of [`Renamed`].
pub const RENAMED: &str = "A domain's name can't be changed. Add the other domain instead.";

impl From<Renamed> for ApiError {
    fn from(_: Renamed) -> Self {
        ApiError::bad_request(RENAMED)
    }
}

/// Leaves the fields a workspace writes itself in `data` (a body in the
/// domain's camelCase shape). `stored` is the row it changes, `None` for a new
/// one.
///
/// # Errors
///
/// [`Renamed`] when the body gives an existing row another name.
pub fn keep_own_fields(
    data: &mut Map<String, Value>,
    stored: Option<&Value>,
) -> Result<(), Renamed> {
    let text = |value: Option<&Value>| value.and_then(Value::as_str).map(str::to_lowercase);
    if let Some(stored) = stored {
        for key in ["name", "tld", "fullDomain"] {
            if let Some(given) = data.remove(key)
                && text(Some(&given)) != text(stored.get(key))
            {
                return Err(Renamed);
            }
        }
    }
    for key in SERVER_FIELDS {
        data.remove(key);
    }

    // Registered through WeldSuite: the registrar is the source.
    let at_registrar = stored.is_some_and(|row| {
        row.get("registrar")
            .and_then(Value::as_str)
            .is_some_and(|registrar| is_managed_registrar(Some(registrar)))
    });
    if at_registrar {
        for key in REGISTRAR_FIELDS {
            data.remove(key);
        }
    } else if data
        .get("registrar")
        .is_some_and(|given| is_managed_registrar(given.as_str()))
    {
        data.remove("registrar");
    }

    // A domain turns active by registering it or proving it.
    let active = Some("active".to_owned());
    if text(data.get("status")) == active
        && stored.map(|row| text(row.get("status"))) != Some(active)
    {
        data.remove("status");
    }

    if let Some(Value::Object(metadata)) = data.get_mut("metadata") {
        metadata.retain(|key, _| !is_server_metadata(key));
        let kept = stored
            .and_then(|row| row.get("metadata"))
            .and_then(Value::as_object);
        for (key, value) in kept.into_iter().flatten() {
            if is_server_metadata(key) {
                metadata.insert(key.clone(), value.clone());
            }
        }
    } else if stored.is_some() {
        // Not an object: clearing it would drop what the server keeps.
        data.remove("metadata");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn kept(data: Value, stored: Option<&Value>) -> Result<Value, Renamed> {
        let Value::Object(mut data) = data else {
            unreachable!("the bodies are objects");
        };
        keep_own_fields(&mut data, stored).map(|()| Value::Object(data))
    }

    #[test]
    fn a_new_domain_starts_unregistered() {
        let body = json!({
            "name": "acme", "tld": "test", "fullDomain": "acme.test", "status": "active",
            "registrar": "WeldSuite", "externalRegistrarId": "x", "registrationStatus": "registered",
            "rtrProcessId": "1", "nameserverVerified": true, "notes": "ours",
            "metadata": { "team": "web", "renewalStatus": "charged", "paidAt": "2026-01-01" },
        });
        assert_eq!(
            kept(body, None),
            Ok(json!({
                "name": "acme", "tld": "test", "fullDomain": "acme.test", "notes": "ours",
                "metadata": { "team": "web" },
            }))
        );
        // A domain registered elsewhere keeps what the workspace knows of it.
        let elsewhere = json!({
            "registrar": "GoDaddy", "expiresAt": "2027-01-01T00:00:00.000Z", "status": "pending",
        });
        assert_eq!(kept(elsewhere.clone(), None), Ok(elsewhere));
    }

    #[test]
    fn a_registered_domain_follows_its_registrar() {
        let stored = json!({
            "name": "acme", "tld": "test", "fullDomain": "acme.test", "status": "active",
            "registrar": "realtimeregister",
            "metadata": { "renewalStatus": "pending", "team": "web" },
        });
        let body = json!({
            "fullDomain": "Acme.test", "registrar": "GoDaddy", "expiresAt": "2099-01-01T00:00:00.000Z",
            "authCode": "x", "status": "active", "autoRenew": false,
            "metadata": { "team": "shop", "renewalStatus": "charged" },
        });
        assert_eq!(
            kept(body, Some(&stored)),
            Ok(json!({
                "status": "active", "autoRenew": false,
                "metadata": { "team": "shop", "renewalStatus": "pending" },
            }))
        );
        assert_eq!(
            kept(json!({ "metadata": null }), Some(&stored)),
            Ok(json!({}))
        );
    }

    #[test]
    fn a_domain_keeps_its_name_and_turns_active_by_proof() {
        let stored = json!({
            "name": "acme", "tld": "test", "fullDomain": "acme.test", "status": "pending",
            "registrar": "GoDaddy", "metadata": null,
        });
        for (key, value) in [
            ("fullDomain", "other.test"),
            ("name", "other"),
            ("tld", "example"),
        ] {
            assert_eq!(
                kept(json!({ key: value }), Some(&stored)),
                Err(Renamed),
                "{key}"
            );
        }
        assert_eq!(
            kept(
                json!({ "status": "active", "registrar": "RealtimeRegister", "notes": "n" }),
                Some(&stored)
            ),
            Ok(json!({ "notes": "n" }))
        );
        assert_eq!(
            kept(
                json!({ "status": "expired", "registrar": "TransIP", "authCode": "x" }),
                Some(&stored)
            ),
            Ok(json!({ "status": "expired", "registrar": "TransIP", "authCode": "x" }))
        );
    }

    #[test]
    fn registrars_weldsuite_operates() {
        for ours in [None, Some(""), Some("weldsuite"), Some("realtimeregister")] {
            assert!(is_managed_registrar(ours), "{ours:?}");
        }
        assert!(!is_managed_registrar(Some("GoDaddy")));
    }
}
