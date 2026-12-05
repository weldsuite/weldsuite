//! Poll rules: what an answer may be for a poll of the show's manifest, and
//! how answers add up. Pure functions, so they are tested without a database.

use std::collections::{BTreeMap, BTreeSet};

use serde_json::{Map, Value, json};

/// The ids of a poll's options.
fn option_ids(poll: &Value) -> Vec<&str> {
    poll["options"]
        .as_array()
        .map(|options| {
            options
                .iter()
                .filter_map(|option| option["id"].as_str())
                .collect()
        })
        .unwrap_or_default()
}

fn scale(poll: &Value) -> (i64, i64) {
    let min = poll["scale"]["min"].as_i64().unwrap_or(1);
    let max = poll["scale"]["max"].as_i64().unwrap_or(5);
    (min, max)
}

fn ids_of<'a>(list: &'a Value, known: &[&str]) -> Result<Vec<&'a str>, &'static str> {
    let items = list.as_array().ok_or("The answer is not valid")?;
    let mut seen = BTreeSet::new();
    let mut ids = Vec::with_capacity(items.len());
    for item in items {
        let id = item.as_str().ok_or("The answer is not valid")?;
        if !known.contains(&id) {
            return Err("That option does not exist");
        }
        if !seen.insert(id) {
            return Err("An option was chosen twice");
        }
        ids.push(id);
    }
    if ids.is_empty() {
        return Err("Choose at least one option");
    }
    Ok(ids)
}

/// The answer in its stored form, or why the poll refuses it.
///
/// # Errors
///
/// A message for the voter when the answer does not fit the poll.
pub(crate) fn check_answer(poll: &Value, answer: &Value) -> Result<Value, &'static str> {
    let known = option_ids(poll);
    match poll["kind"].as_str() {
        Some("single") => {
            let option = answer["option"].as_str().ok_or("The answer is not valid")?;
            if known.contains(&option) {
                Ok(json!({ "option": option }))
            } else {
                Err("That option does not exist")
            }
        }
        Some("multiple") => {
            let ids = ids_of(&answer["options"], &known)?;
            let most = poll["maxChoices"]
                .as_u64()
                .and_then(|most| usize::try_from(most).ok())
                .unwrap_or(known.len());
            if ids.len() > most {
                return Err("Too many options chosen");
            }
            Ok(json!({ "options": ids }))
        }
        Some("rating") => {
            let (min, max) = scale(poll);
            let score = answer["score"].as_i64().ok_or("The answer is not valid")?;
            if (min..=max).contains(&score) {
                Ok(json!({ "score": score }))
            } else {
                Err("The score is outside the scale")
            }
        }
        Some("ranking") => {
            let ids = ids_of(&answer["ranking"], &known)?;
            Ok(json!({ "ranking": ids }))
        }
        _ => Err("This poll takes no answers"),
    }
}

/// `PollResult` of a poll given every stored answer.
pub(crate) fn aggregate(poll: &Value, answers: &[Value]) -> Value {
    let mut counts: BTreeMap<String, i64> = BTreeMap::new();
    for id in option_ids(poll) {
        counts.insert(id.to_owned(), 0);
    }
    let mut scores = 0i64;
    let mut rated = 0i64;
    let total = i64::try_from(option_ids(poll).len()).unwrap_or(0);
    for answer in answers {
        if let Some(option) = answer["option"].as_str() {
            *counts.entry(option.to_owned()).or_default() += 1;
        }
        if let Some(options) = answer["options"].as_array() {
            for option in options.iter().filter_map(Value::as_str) {
                *counts.entry(option.to_owned()).or_default() += 1;
            }
        }
        if let Some(score) = answer["score"].as_i64() {
            *counts.entry(score.to_string()).or_default() += 1;
            scores += score;
            rated += 1;
        }
        if let Some(ranking) = answer["ranking"].as_array() {
            // Borda: the best of n gets n points, the next n - 1, and so on.
            for (place, option) in ranking.iter().filter_map(Value::as_str).enumerate() {
                let place = i64::try_from(place).unwrap_or(0);
                *counts.entry(option.to_owned()).or_default() += (total - place).max(1);
            }
        }
    }
    let mut result = Map::new();
    result.insert("pollId".into(), poll["id"].clone());
    result.insert("slideId".into(), poll["slideId"].clone());
    result.insert("responses".into(), json!(answers.len()));
    result.insert("counts".into(), json!(counts));
    if rated > 0 {
        #[allow(
            clippy::cast_precision_loss,
            reason = "a tally of a few thousand votes"
        )]
        let average = scores as f64 / rated as f64;
        result.insert("average".into(), json!(average));
    }
    Value::Object(result)
}

/// The poll of the manifest with this id.
pub(crate) fn find_poll<'a>(manifest: &'a Value, poll_id: &str) -> Option<&'a Value> {
    manifest
        .as_array()?
        .iter()
        .find(|poll| poll["id"].as_str() == Some(poll_id))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn poll(kind: &str) -> Value {
        json!({
            "id": "p1", "slideId": "s1", "kind": kind, "maxChoices": 2,
            "options": [{ "id": "a", "label": "A" }, { "id": "b", "label": "B" }, { "id": "c", "label": "C" }],
            "scale": { "min": 1, "max": 5 },
        })
    }

    #[test]
    fn a_single_choice_must_be_an_option() {
        assert!(check_answer(&poll("single"), &json!({ "option": "a" })).is_ok());
        assert!(check_answer(&poll("single"), &json!({ "option": "z" })).is_err());
        assert!(check_answer(&poll("single"), &json!({ "score": 3 })).is_err());
    }

    #[test]
    fn multiple_choice_respects_the_most_and_duplicates() {
        let multiple = poll("multiple");
        assert!(check_answer(&multiple, &json!({ "options": ["a", "b"] })).is_ok());
        assert!(check_answer(&multiple, &json!({ "options": ["a", "b", "c"] })).is_err());
        assert!(check_answer(&multiple, &json!({ "options": ["a", "a"] })).is_err());
        assert!(check_answer(&multiple, &json!({ "options": [] })).is_err());
    }

    #[test]
    fn a_rating_stays_on_the_scale() {
        assert!(check_answer(&poll("rating"), &json!({ "score": 5 })).is_ok());
        assert!(check_answer(&poll("rating"), &json!({ "score": 6 })).is_err());
    }

    #[test]
    fn answers_add_up_per_kind() {
        let single = aggregate(
            &poll("single"),
            &[
                json!({ "option": "a" }),
                json!({ "option": "a" }),
                json!({ "option": "b" }),
            ],
        );
        assert_eq!(single["responses"], 3);
        assert_eq!(single["counts"]["a"], 2);
        assert_eq!(single["counts"]["c"], 0);

        let rating = aggregate(
            &poll("rating"),
            &[json!({ "score": 2 }), json!({ "score": 4 })],
        );
        assert!((rating["average"].as_f64().expect("average") - 3.0).abs() < f64::EPSILON);

        let ranking = aggregate(
            &poll("ranking"),
            &[
                json!({ "ranking": ["a", "b", "c"] }),
                json!({ "ranking": ["b", "a", "c"] }),
            ],
        );
        assert_eq!(ranking["counts"]["a"], 5);
        assert_eq!(ranking["counts"]["b"], 5);
        assert_eq!(ranking["counts"]["c"], 2);
    }
}
