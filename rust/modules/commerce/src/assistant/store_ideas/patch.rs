//! The RFC 6902 operations a change uses, on a JSON document.

use serde_json::Value;

fn unescape(token: &str) -> String {
    token.replace("~1", "/").replace("~0", "~")
}

/// The parent of `path` in the document, and the last token.
fn split(path: &str) -> Option<(String, String)> {
    let (parent, last) = path.rsplit_once('/')?;
    Some((parent.to_owned(), unescape(last)))
}

fn index(token: &str, len: usize, end: bool) -> Option<usize> {
    if token == "-" {
        return end.then_some(len);
    }
    if token.len() > 1 && token.starts_with('0') {
        return None;
    }
    let at: usize = token.parse().ok()?;
    (at < len || (end && at == len)).then_some(at)
}

fn add(document: &mut Value, path: &str, value: Value) -> bool {
    let Some((parent, token)) = split(path) else {
        return false;
    };
    match document.pointer_mut(&parent) {
        Some(Value::Object(map)) => {
            map.insert(token, value);
            true
        }
        Some(Value::Array(items)) => match index(&token, items.len(), true) {
            Some(at) => {
                items.insert(at, value);
                true
            }
            None => false,
        },
        _ => false,
    }
}

fn remove(document: &mut Value, path: &str) -> Option<Value> {
    let (parent, token) = split(path)?;
    match document.pointer_mut(&parent)? {
        Value::Object(map) => map.remove(&token),
        Value::Array(items) => index(&token, items.len(), false).map(|at| items.remove(at)),
        _ => None,
    }
}

/// Applies one operation; `false` when it does not fit the document.
pub(super) fn apply(document: &mut Value, patch: &Value) -> bool {
    let Some(at) = patch["path"].as_str() else {
        return false;
    };
    match patch["op"].as_str() {
        Some("add") => add(document, at, patch["value"].clone()),
        Some("replace") => match document.pointer_mut(at) {
            Some(found) if !at.is_empty() => {
                *found = patch["value"].clone();
                true
            }
            _ => false,
        },
        Some("remove") => remove(document, at).is_some(),
        Some("move") => {
            let Some(from) = patch["from"].as_str() else {
                return false;
            };
            if at.starts_with(&format!("{from}/")) {
                return false;
            }
            remove(document, from).is_some_and(|value| add(document, at, value))
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn operations_change_objects_and_lists() {
        let mut document = json!({ "list": [1, 2], "a/b": 1 });
        let run = |document: &mut Value, patch: Value| apply(document, &patch);
        assert!(run(
            &mut document,
            json!({ "op": "add", "path": "/list/-", "value": 3 })
        ));
        assert!(run(
            &mut document,
            json!({ "op": "move", "path": "/list/0", "from": "/list/2" })
        ));
        assert!(run(
            &mut document,
            json!({ "op": "replace", "path": "/a~1b", "value": 2 })
        ));
        assert!(run(
            &mut document,
            json!({ "op": "remove", "path": "/list/1" })
        ));
        assert_eq!(document, json!({ "list": [3, 2], "a/b": 2 }));
        assert!(!run(
            &mut document,
            json!({ "op": "replace", "path": "/c", "value": 2 })
        ));
        assert!(!run(
            &mut document,
            json!({ "op": "add", "path": "/list/9", "value": 2 })
        ));
    }
}
