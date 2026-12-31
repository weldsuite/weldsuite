//! Whether what arrives at a notification address comes from Graph.

use serde::Deserialize;

/// The most a delivery may weigh. Graph sends a few hundred bytes for each
/// notification, and the address is open to anyone.
const DELIVERY_LIMIT: usize = 256 * 1024;

/// What `WeldSuite` reads of a delivery. Its proof of origin is inside it, so
/// it is read before it is trusted, and nothing else of it is kept.
#[derive(Deserialize)]
struct Delivery {
    value: Vec<Notification>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Notification {
    client_state: Option<String>,
}

/// Whether every notification of a delivery repeats the subscription's
/// `clientState`, which only Graph and the connection know.
pub fn is_from_graph(body: &[u8], client_state: Option<&str>) -> bool {
    let Some(expected) = client_state.filter(|state| !state.is_empty()) else {
        return false;
    };
    if body.len() > DELIVERY_LIMIT {
        return false;
    }
    let Ok(delivery) = serde_json::from_slice::<Delivery>(body) else {
        return false;
    };
    !delivery.value.is_empty()
        && delivery.value.iter().all(|one| {
            one.client_state
                .as_deref()
                .is_some_and(|given| same(given, expected))
        })
}

/// Compares in constant time.
fn same(given: &str, expected: &str) -> bool {
    given.len() == expected.len()
        && given
            .bytes()
            .zip(expected.bytes())
            .fold(0, |differs, (a, b)| differs | (a ^ b))
            == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_notification_needs_the_client_state() {
        let body = br#"{"value":[{"clientState":"abc"},{"clientState":"abc"}]}"#;
        assert!(is_from_graph(body, Some("abc")));
        assert!(!is_from_graph(body, Some("abd")));
        assert!(!is_from_graph(body, Some("")));
        assert!(!is_from_graph(body, None));
        for refused in [
            r#"{"value":[]}"#,
            r#"{"value":[{"clientState":"abc"},{}]}"#,
            r#"{"value":[{"clientState":"abc"},{"clientState":"x"}]}"#,
            "no json",
        ] {
            assert!(!is_from_graph(refused.as_bytes(), Some("abc")), "{refused}");
        }
    }

    #[test]
    fn a_delivery_over_the_limit_is_refused() {
        let one = r#"{"clientState":"abc"}"#;
        let many = vec![one; DELIVERY_LIMIT / one.len() + 1].join(",");
        assert!(!is_from_graph(
            format!(r#"{{"value":[{many}]}}"#).as_bytes(),
            Some("abc")
        ));
    }
}
