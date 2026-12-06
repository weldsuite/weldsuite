//! CVSS base scores from vector strings, for advisories that carry a vector
//! and no number (OSV's `severity[].score` is the vector).
//!
//! - v3.0 and v3.1: the base score formulas of the specifications
//!   (<https://www.first.org/cvss/v3.1/specification-document>). 3.1 rounds
//!   with the spec's `Roundup`, 3.0 with a plain ceiling to one decimal.
//! - v4.0: a port of FIRST's reference calculator
//!   (<https://github.com/FIRSTdotorg/cvss-v4-calculator>, BSD-2-Clause,
//!   Copyright FIRST, Red Hat, and contributors): the `MacroVector` table
//!   (`cvss4_table.rs`), the highest-severity vectors per equivalence class,
//!   and the severity distance interpolation. Only the base metrics matter
//!   for the score here (threat `E` defaults to `A` and the environmental
//!   metrics to the base values, as the calculator does for `X`), so this is
//!   the CVSS-B score. The vector `CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N`
//!   scores 9.3, and the tests compare against the reference implementation's
//!   output for a spread of vectors.

use std::collections::HashMap;

use super::cvss4_table::MACRO_SCORES;

/// Which CVSS generation a vector is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum Version {
    V2,
    V3,
    V4,
}

/// A parsed vector with its base score.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct Scored {
    pub(super) version: Version,
    pub(super) score: f64,
    pub(super) vector: String,
}

/// The version a vector string declares, by its prefix.
pub(super) fn version_of(vector: &str) -> Option<Version> {
    let vector = vector.trim();
    if vector.starts_with("CVSS:4.0/") {
        Some(Version::V4)
    } else if vector.starts_with("CVSS:3.0/") || vector.starts_with("CVSS:3.1/") {
        Some(Version::V3)
    } else if vector.starts_with("AV:") {
        Some(Version::V2)
    } else {
        None
    }
}

/// The base score of a v3.x or v4.0 vector. `None` for v2 vectors (not
/// scored here) and for anything malformed.
pub(super) fn score(vector: &str) -> Option<Scored> {
    let vector = vector.trim();
    let version = version_of(vector)?;
    let score = match version {
        Version::V3 => v3_base(vector)?,
        Version::V4 => v4_base(vector)?,
        Version::V2 => return None,
    };
    Some(Scored {
        version,
        score,
        vector: vector.to_owned(),
    })
}

fn metrics(vector: &str) -> Option<HashMap<&str, &str>> {
    let mut parts = vector.split('/');
    parts.next()?; // the `CVSS:x.y` prefix
    let mut map = HashMap::new();
    for part in parts {
        let (key, value) = part.split_once(':')?;
        if key.is_empty() || value.is_empty() || map.insert(key, value).is_some() {
            return None;
        }
    }
    Some(map)
}

// ---- v3.0 and v3.1 ----

#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_precision_loss,
    reason = "the specification's integer rounding on values below 100"
)]
fn roundup31(input: f64) -> f64 {
    // The specification's integer implementation, avoiding float noise.
    let int_input = (input * 100_000.0).round() as i64;
    if int_input % 10_000 == 0 {
        int_input as f64 / 100_000.0
    } else {
        ((int_input / 10_000) + 1) as f64 / 10.0
    }
}

fn roundup30(input: f64) -> f64 {
    (input * 10.0).ceil() / 10.0
}

fn v3_base(vector: &str) -> Option<f64> {
    let is_31 = vector.starts_with("CVSS:3.1/");
    let map = metrics(vector)?;
    let pick = |key: &str| map.get(key).copied();
    let scope_changed = match pick("S")? {
        "U" => false,
        "C" => true,
        _ => return None,
    };
    let av = match pick("AV")? {
        "N" => 0.85,
        "A" => 0.62,
        "L" => 0.55,
        "P" => 0.2,
        _ => return None,
    };
    let ac = match pick("AC")? {
        "L" => 0.77,
        "H" => 0.44,
        _ => return None,
    };
    let pr = match (pick("PR")?, scope_changed) {
        ("N", _) => 0.85,
        ("L", false) => 0.62,
        ("L", true) => 0.68,
        ("H", false) => 0.27,
        ("H", true) => 0.5,
        _ => return None,
    };
    let ui = match pick("UI")? {
        "N" => 0.85,
        "R" => 0.62,
        _ => return None,
    };
    let cia = |key: &str| match pick(key)? {
        "H" => Some(0.56),
        "L" => Some(0.22),
        "N" => Some(0.0),
        _ => None,
    };
    let (c, i, a) = (cia("C")?, cia("I")?, cia("A")?);

    let iss: f64 = 1.0 - (1.0 - c) * (1.0 - i) * (1.0 - a);
    let impact: f64 = if scope_changed {
        7.52 * (iss - 0.029) - 3.25 * (iss - 0.02_f64).powi(15)
    } else {
        6.42 * iss
    };
    let exploitability: f64 = 8.22 * av * ac * pr * ui;
    let round = if is_31 { roundup31 } else { roundup30 };
    if impact <= 0.0 {
        return Some(0.0);
    }
    let raw = if scope_changed {
        (1.08 * (impact + exploitability)).min(10.0)
    } else {
        (impact + exploitability).min(10.0)
    };
    Some(round(raw))
}

// ---- v4.0 ----

fn macro_score(key: &str) -> Option<f64> {
    MACRO_SCORES
        .binary_search_by(|(candidate, _)| (*candidate).cmp(key))
        .ok()
        .map(|index| MACRO_SCORES[index].1)
}

/// The highest-severity vectors of each equivalence class (the reference
/// calculator's `max_composed.js`).
const EQ1_MAX: [&[&str]; 3] = [
    &["AV:N/PR:N/UI:N/"],
    &["AV:A/PR:N/UI:N/", "AV:N/PR:L/UI:N/", "AV:N/PR:N/UI:P/"],
    &["AV:P/PR:N/UI:N/", "AV:A/PR:L/UI:P/"],
];
const EQ2_MAX: [&[&str]; 2] = [&["AC:L/AT:N/"], &["AC:H/AT:N/", "AC:L/AT:P/"]];
/// Indexed by EQ3, then EQ6.
const EQ3_EQ6_MAX: [[&[&str]; 2]; 3] = [
    [
        &["VC:H/VI:H/VA:H/CR:H/IR:H/AR:H/"],
        &[
            "VC:H/VI:H/VA:L/CR:M/IR:M/AR:H/",
            "VC:H/VI:H/VA:H/CR:M/IR:M/AR:M/",
        ],
    ],
    [
        &[
            "VC:L/VI:H/VA:H/CR:H/IR:H/AR:H/",
            "VC:H/VI:L/VA:H/CR:H/IR:H/AR:H/",
        ],
        &[
            "VC:L/VI:H/VA:L/CR:H/IR:M/AR:H/",
            "VC:L/VI:H/VA:H/CR:H/IR:M/AR:M/",
            "VC:H/VI:L/VA:H/CR:M/IR:H/AR:M/",
            "VC:H/VI:L/VA:L/CR:M/IR:H/AR:H/",
            "VC:L/VI:L/VA:H/CR:H/IR:H/AR:M/",
        ],
    ],
    [&[], &["VC:L/VI:L/VA:L/CR:H/IR:H/AR:H/"]],
];
const EQ4_MAX: [&[&str]; 3] = [
    &["SC:H/SI:S/SA:S/"],
    &["SC:H/SI:H/SA:H/"],
    &["SC:L/SI:L/SA:L/"],
];
const EQ5_MAX: [&[&str]; 3] = [&["E:A/"], &["E:P/"], &["E:U/"]];

/// The reference calculator's `maxSeverity` (the depth of each class, +1).
const MAX_SEVERITY_EQ1: [f64; 3] = [1.0, 4.0, 5.0];
const MAX_SEVERITY_EQ2: [f64; 2] = [1.0, 2.0];
/// Indexed by EQ3, then EQ6 (EQ3 = 2 only has EQ6 = 1).
const MAX_SEVERITY_EQ3_EQ6: [[f64; 2]; 3] = [[7.0, 6.0], [8.0, 8.0], [0.0, 10.0]];
const MAX_SEVERITY_EQ4: [f64; 3] = [6.0, 5.0, 4.0];

struct V4<'a> {
    map: HashMap<&'a str, &'a str>,
}

impl<'a> V4<'a> {
    /// The reference calculator's `m()`: defaults for the unset threat and
    /// requirement metrics, and modified metrics overriding the base ones.
    fn m(&self, metric: &str) -> &'a str {
        let selected = self.map.get(metric).copied().unwrap_or("X");
        match (metric, selected) {
            ("E", "X") => return "A",
            ("CR" | "IR" | "AR", "X") => return "H",
            _ => {}
        }
        if let Some(modified) = self.map.get(format!("M{metric}").as_str())
            && *modified != "X"
        {
            return modified;
        }
        selected
    }

    fn macro_vector(&self) -> [usize; 6] {
        let m = |metric: &str| self.m(metric);
        let eq1 = if m("AV") == "N" && m("PR") == "N" && m("UI") == "N" {
            0
        } else if (m("AV") == "N" || m("PR") == "N" || m("UI") == "N") && m("AV") != "P" {
            1
        } else {
            2
        };
        let eq2 = usize::from(!(m("AC") == "L" && m("AT") == "N"));
        let eq3 = if m("VC") == "H" && m("VI") == "H" {
            0
        } else if m("VC") == "H" || m("VI") == "H" || m("VA") == "H" {
            1
        } else {
            2
        };
        let eq4 = if m("MSI") == "S" || m("MSA") == "S" {
            0
        } else if m("SC") == "H" || m("SI") == "H" || m("SA") == "H" {
            1
        } else {
            2
        };
        let eq5 = match m("E") {
            "A" => 0,
            "P" => 1,
            _ => 2,
        };
        let eq6 = usize::from(
            !((m("CR") == "H" && m("VC") == "H")
                || (m("IR") == "H" && m("VI") == "H")
                || (m("AR") == "H" && m("VA") == "H")),
        );
        [eq1, eq2, eq3, eq4, eq5, eq6]
    }
}

fn key_of(digits: [usize; 6]) -> String {
    digits.iter().map(usize::to_string).collect()
}

#[allow(
    clippy::match_same_arms,
    reason = "one arm per metric value, as the specification lists them"
)]
fn level_table(metric: &str, value: &str) -> Option<f64> {
    Some(match (metric, value) {
        ("AV", "N") => 0.0,
        ("AV", "A") => 0.1,
        ("AV", "L") => 0.2,
        ("AV", "P") => 0.3,
        ("PR", "N") => 0.0,
        ("PR", "L") => 0.1,
        ("PR", "H") => 0.2,
        ("UI", "N") => 0.0,
        ("UI", "P") => 0.1,
        ("UI", "A") => 0.2,
        ("AC", "L") => 0.0,
        ("AC", "H") => 0.1,
        ("AT", "N") => 0.0,
        ("AT", "P") => 0.1,
        ("VC" | "VI" | "VA", "H") => 0.0,
        ("VC" | "VI" | "VA", "L") => 0.1,
        ("VC" | "VI" | "VA", "N") => 0.2,
        ("SC", "H") => 0.1,
        ("SC", "L") => 0.2,
        ("SC", "N") => 0.3,
        ("SI" | "SA", "S") => 0.0,
        ("SI" | "SA", "H") => 0.1,
        ("SI" | "SA", "L") => 0.2,
        ("SI" | "SA", "N") => 0.3,
        ("CR" | "IR" | "AR", "H") => 0.0,
        ("CR" | "IR" | "AR", "M") => 0.1,
        ("CR" | "IR" | "AR", "L") => 0.2,
        _ => return None,
    })
}

/// A highest-severity vector, `AV:N/PR:N/…/`, as metric to value.
fn parse_max(composed: &str) -> HashMap<&str, &str> {
    composed
        .split('/')
        .filter_map(|part| part.split_once(':'))
        .collect()
}

const DISTANCE_METRICS: [&str; 14] = [
    "AV", "PR", "UI", "AC", "AT", "VC", "VI", "VA", "SC", "SI", "SA", "CR", "IR", "AR",
];

/// Which values each metric accepts, for validation.
fn valid_value(metric: &str, value: &str) -> bool {
    match metric {
        "AV" | "MAV" => matches!(value, "N" | "A" | "L" | "P") || (metric == "MAV" && value == "X"),
        "AC" | "MAC" => matches!(value, "L" | "H") || (metric == "MAC" && value == "X"),
        "AT" | "MAT" => matches!(value, "N" | "P") || (metric == "MAT" && value == "X"),
        "PR" | "MPR" => matches!(value, "N" | "L" | "H") || (metric == "MPR" && value == "X"),
        "UI" | "MUI" => matches!(value, "N" | "P" | "A") || (metric == "MUI" && value == "X"),
        "VC" | "VI" | "VA" | "MVC" | "MVI" | "MVA" => {
            matches!(value, "H" | "L" | "N") || (metric.starts_with('M') && value == "X")
        }
        "SC" | "MSC" => matches!(value, "H" | "L" | "N") || (metric == "MSC" && value == "X"),
        "SI" | "SA" => matches!(value, "H" | "L" | "N"),
        "MSI" | "MSA" => matches!(value, "S" | "H" | "L" | "N" | "X"),
        "E" => matches!(value, "X" | "A" | "P" | "U"),
        "CR" | "IR" | "AR" => matches!(value, "X" | "H" | "M" | "L"),
        // Supplemental metrics (S, AU, R, V, RE, U) don't affect the score.
        "S" | "AU" | "R" | "V" | "RE" | "U" => true,
        _ => false,
    }
}

#[allow(
    clippy::too_many_lines,
    reason = "a straight port of the reference calculator"
)]
fn v4_base(vector: &str) -> Option<f64> {
    let map = metrics(vector)?;
    for required in [
        "AV", "AC", "AT", "PR", "UI", "VC", "VI", "VA", "SC", "SI", "SA",
    ] {
        map.get(required)?;
    }
    if !map.iter().all(|(metric, value)| valid_value(metric, value)) {
        return None;
    }
    let cvss = V4 { map };

    // No impact on any system: score 0.
    if ["VC", "VI", "VA", "SC", "SI", "SA"]
        .iter()
        .all(|metric| cvss.m(metric) == "N")
    {
        return Some(0.0);
    }

    let digits = cvss.macro_vector();
    let [eq1, eq2, eq3, eq4, eq5, eq6] = digits;
    let mut value = macro_score(&key_of(digits))?;

    let with = |index: usize| {
        let mut next = digits;
        next[index] += 1;
        macro_score(&key_of(next))
    };
    let score_eq1_next = with(0);
    let score_eq2_next = with(1);
    let score_eq3_eq6_next = match (eq3, eq6) {
        (1 | 0, 1) => with(2),
        (1, 0) => with(5),
        (0, 0) => {
            let left = with(5);
            let right = with(2);
            // The reference compares with `>`, which is false when either
            // side doesn't exist; then the right one is taken.
            match (left, right) {
                (Some(left), Some(right)) if left > right => Some(left),
                _ => right,
            }
        }
        _ => {
            let mut next = digits;
            next[2] += 1;
            next[5] += 1;
            macro_score(&key_of(next))
        }
    };
    let score_eq4_next = with(3);
    let score_eq5_next = with(4);

    // The highest-severity vector in the MacroVector that is at least as
    // severe as this vector, metric by metric.
    let mut max_vectors: Vec<String> = Vec::new();
    for eq1_max in *EQ1_MAX.get(eq1)? {
        for eq2_max in *EQ2_MAX.get(eq2)? {
            for eq3_eq6_max in *EQ3_EQ6_MAX.get(eq3)?.get(eq6)? {
                for eq4_max in *EQ4_MAX.get(eq4)? {
                    for eq5_max in *EQ5_MAX.get(eq5)? {
                        max_vectors
                            .push(format!("{eq1_max}{eq2_max}{eq3_eq6_max}{eq4_max}{eq5_max}"));
                    }
                }
            }
        }
    }
    let mut distances: HashMap<&str, f64> = HashMap::new();
    for max_vector in &max_vectors {
        let max = parse_max(max_vector);
        distances.clear();
        let mut ok = true;
        for metric in DISTANCE_METRICS {
            let own = level_table(metric, cvss.m(metric))?;
            let top = level_table(metric, max.get(metric).copied()?)?;
            let distance = own - top;
            if distance < 0.0 {
                ok = false;
            }
            distances.insert(metric, distance);
        }
        if ok {
            break;
        }
    }
    let d = |metric: &str| distances.get(metric).copied().unwrap_or(0.0);

    let current_eq1 = d("AV") + d("PR") + d("UI");
    let current_eq2 = d("AC") + d("AT");
    let current_eq3_eq6 = d("VC") + d("VI") + d("VA") + d("CR") + d("IR") + d("AR");
    let current_eq4 = d("SC") + d("SI") + d("SA");

    let step = 0.1;
    let max_eq1 = MAX_SEVERITY_EQ1[eq1] * step;
    let max_eq2 = MAX_SEVERITY_EQ2[eq2] * step;
    let max_eq3_eq6 = MAX_SEVERITY_EQ3_EQ6[eq3][eq6] * step;
    let max_eq4 = MAX_SEVERITY_EQ4[eq4] * step;

    let mut existing = 0.0_f64;
    let mut total = 0.0_f64;
    let mut add = |next: Option<f64>, current: f64, max: f64| {
        if let Some(next) = next {
            existing += 1.0;
            let available = value - next;
            total += available * (current / max);
        }
    };
    add(score_eq1_next, current_eq1, max_eq1);
    add(score_eq2_next, current_eq2, max_eq2);
    add(score_eq3_eq6_next, current_eq3_eq6, max_eq3_eq6);
    add(score_eq4_next, current_eq4, max_eq4);
    // EQ5's proportion is always 0, but it still counts as a lower macro.
    if score_eq5_next.is_some() {
        existing += 1.0;
    }
    let mean = if existing == 0.0 {
        0.0
    } else {
        total / existing
    };

    value -= mean;
    let value = value.clamp(0.0, 10.0);
    Some((value * 10.0).round() / 10.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(vector: &str) -> f64 {
        score(vector)
            .unwrap_or_else(|| panic!("scored {vector}"))
            .score
    }

    #[test]
    fn v31_known_vectors() {
        let cases = [
            ("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H", 9.8),
            ("CVSS:3.1/AV:N/AC:L/PR:H/UI:N/S:U/C:H/I:H/A:H", 7.2),
            ("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H", 10.0),
            ("CVSS:3.1/AV:L/AC:L/PR:N/UI:R/S:U/C:H/I:H/A:H", 7.8),
            ("CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N", 6.1),
            ("CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:N/A:N", 5.9),
            ("CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:L/I:N/A:N", 4.3),
            ("CVSS:3.1/AV:P/AC:H/PR:H/UI:R/S:U/C:L/I:N/A:N", 1.6),
            ("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N", 0.0),
            // The CVE-2021-44228 vector.
            ("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H", 10.0),
            // Scope changed with low privileges (PR weight 0.68).
            ("CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:C/C:H/I:H/A:H", 9.9),
        ];
        for (vector, expected) in cases {
            assert!((s(vector) - expected).abs() < f64::EPSILON, "{vector}");
        }
    }

    #[test]
    fn v30_uses_the_older_rounding() {
        assert!((s("CVSS:3.0/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H") - 9.8).abs() < f64::EPSILON);
        assert!((s("CVSS:3.0/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N") - 6.1).abs() < f64::EPSILON);
    }

    #[test]
    fn malformed_vectors_do_not_score() {
        for vector in [
            "",
            "CVSS:3.1/AV:N",
            "CVSS:3.1/AV:X/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H",
            "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H/AV:N",
            "CVSS:4.0/AV:N",
            "AV:N/AC:L/Au:N/C:P/I:P/A:P",
            "9.8",
        ] {
            assert!(score(vector).is_none(), "{vector}");
        }
    }

    #[test]
    fn v4_spec_examples() {
        let base = "CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N";
        assert!((s(base) - 9.3).abs() < f64::EPSILON);
        let none = "CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:N/VA:N/SC:N/SI:N/SA:N";
        assert!(s(none).abs() < f64::EPSILON);
        let both = "CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:H/SI:H/SA:H";
        assert!((s(both) - 10.0).abs() < f64::EPSILON);
    }

    #[test]
    fn v4_matches_the_reference_calculator() {
        // Scores computed by FIRST's reference calculator (cvss_score.js,
        // run under Node) for these vectors.
        let mut checked = 0;
        for line in include_str!("cvss4_reference.tsv").lines() {
            let (vector, expected) = line.split_once('\t').expect("a tab");
            let expected: f64 = expected.parse().expect("a score");
            let got = s(vector);
            assert!(
                (got - expected).abs() < 1e-9,
                "{vector}: {got} vs {expected}"
            );
            checked += 1;
        }
        assert!(checked > 1000);
    }

    #[test]
    fn severity_of_version() {
        assert_eq!(version_of("CVSS:4.0/AV:N"), Some(Version::V4));
        assert_eq!(version_of("CVSS:3.1/AV:N"), Some(Version::V3));
        assert_eq!(version_of("nope"), None);
    }
}
