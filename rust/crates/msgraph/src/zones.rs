//! Exchange names time zones as Windows does (`W. Europe Standard Time`) and
//! accepts only some IANA names. Unicode CLDR's `windowsZones` says which
//! belong together; these are the ones in use.

/// The Windows name with its IANA zones, CLDR's default first.
const ZONES: &[(&str, &[&str])] = &[
    ("UTC", &["UTC", "Etc/UTC", "Etc/GMT"]),
    (
        "GMT Standard Time",
        &[
            "Europe/London",
            "Europe/Dublin",
            "Europe/Lisbon",
            "Atlantic/Canary",
        ],
    ),
    (
        "Greenwich Standard Time",
        &[
            "Atlantic/Reykjavik",
            "Africa/Abidjan",
            "Africa/Accra",
            "Africa/Dakar",
        ],
    ),
    (
        "W. Europe Standard Time",
        &[
            "Europe/Berlin",
            "Europe/Amsterdam",
            "Europe/Vienna",
            "Europe/Zurich",
            "Europe/Rome",
            "Europe/Stockholm",
            "Europe/Oslo",
            "Europe/Luxembourg",
            "Europe/Monaco",
            "Europe/Malta",
            "Europe/Andorra",
            "Europe/San_Marino",
            "Europe/Vaduz",
            "Europe/Vatican",
        ],
    ),
    (
        "Romance Standard Time",
        &[
            "Europe/Paris",
            "Europe/Brussels",
            "Europe/Madrid",
            "Europe/Copenhagen",
        ],
    ),
    (
        "Central Europe Standard Time",
        &[
            "Europe/Budapest",
            "Europe/Prague",
            "Europe/Bratislava",
            "Europe/Ljubljana",
            "Europe/Belgrade",
            "Europe/Podgorica",
            "Europe/Tirane",
        ],
    ),
    (
        "Central European Standard Time",
        &[
            "Europe/Warsaw",
            "Europe/Zagreb",
            "Europe/Sarajevo",
            "Europe/Skopje",
        ],
    ),
    (
        "GTB Standard Time",
        &["Europe/Bucharest", "Europe/Athens", "Asia/Nicosia"],
    ),
    (
        "FLE Standard Time",
        &[
            "Europe/Kyiv",
            "Europe/Kiev",
            "Europe/Helsinki",
            "Europe/Riga",
            "Europe/Tallinn",
            "Europe/Vilnius",
            "Europe/Sofia",
        ],
    ),
    ("E. Europe Standard Time", &["Europe/Chisinau"]),
    ("Turkey Standard Time", &["Europe/Istanbul"]),
    ("Russian Standard Time", &["Europe/Moscow"]),
    ("Morocco Standard Time", &["Africa/Casablanca"]),
    ("Egypt Standard Time", &["Africa/Cairo"]),
    ("South Africa Standard Time", &["Africa/Johannesburg"]),
    (
        "W. Central Africa Standard Time",
        &["Africa/Lagos", "Africa/Algiers", "Africa/Tunis"],
    ),
    ("E. Africa Standard Time", &["Africa/Nairobi"]),
    ("Israel Standard Time", &["Asia/Jerusalem"]),
    ("Arab Standard Time", &["Asia/Riyadh"]),
    ("Arabian Standard Time", &["Asia/Dubai"]),
    ("Pakistan Standard Time", &["Asia/Karachi"]),
    ("India Standard Time", &["Asia/Kolkata", "Asia/Calcutta"]),
    ("Bangladesh Standard Time", &["Asia/Dhaka"]),
    (
        "SE Asia Standard Time",
        &["Asia/Bangkok", "Asia/Jakarta", "Asia/Ho_Chi_Minh"],
    ),
    ("China Standard Time", &["Asia/Shanghai", "Asia/Hong_Kong"]),
    (
        "Singapore Standard Time",
        &["Asia/Singapore", "Asia/Manila", "Asia/Kuala_Lumpur"],
    ),
    ("Taipei Standard Time", &["Asia/Taipei"]),
    ("W. Australia Standard Time", &["Australia/Perth"]),
    ("Tokyo Standard Time", &["Asia/Tokyo"]),
    ("Korea Standard Time", &["Asia/Seoul"]),
    ("Cen. Australia Standard Time", &["Australia/Adelaide"]),
    ("E. Australia Standard Time", &["Australia/Brisbane"]),
    (
        "AUS Eastern Standard Time",
        &["Australia/Sydney", "Australia/Melbourne"],
    ),
    ("New Zealand Standard Time", &["Pacific/Auckland"]),
    ("Azores Standard Time", &["Atlantic/Azores"]),
    ("Newfoundland Standard Time", &["America/St_Johns"]),
    ("E. South America Standard Time", &["America/Sao_Paulo"]),
    (
        "Argentina Standard Time",
        &["America/Argentina/Buenos_Aires", "America/Buenos_Aires"],
    ),
    (
        "SA Eastern Standard Time",
        &["America/Cayenne", "America/Paramaribo"],
    ),
    (
        "SA Western Standard Time",
        &["America/La_Paz", "America/Curacao", "America/Puerto_Rico"],
    ),
    ("Pacific SA Standard Time", &["America/Santiago"]),
    (
        "SA Pacific Standard Time",
        &["America/Bogota", "America/Lima"],
    ),
    ("Atlantic Standard Time", &["America/Halifax"]),
    (
        "Eastern Standard Time",
        &["America/New_York", "America/Toronto", "America/Detroit"],
    ),
    (
        "Central Standard Time",
        &["America/Chicago", "America/Winnipeg"],
    ),
    ("Central Standard Time (Mexico)", &["America/Mexico_City"]),
    (
        "Mountain Standard Time",
        &["America/Denver", "America/Edmonton"],
    ),
    ("US Mountain Standard Time", &["America/Phoenix"]),
    (
        "Pacific Standard Time",
        &["America/Los_Angeles", "America/Vancouver"],
    ),
    ("Alaskan Standard Time", &["America/Anchorage"]),
    ("Hawaiian Standard Time", &["Pacific/Honolulu"]),
];

/// The Windows name of an IANA zone; `None` for one that isn't listed.
pub fn windows_zone(iana: &str) -> Option<&'static str> {
    ZONES
        .iter()
        .find(|(_, zones)| zones.iter().any(|zone| zone.eq_ignore_ascii_case(iana)))
        .map(|(windows, _)| *windows)
}

/// The IANA zone of a name Exchange gives, which may be an IANA name itself.
pub fn iana_zone(name: &str) -> Option<&'static str> {
    ZONES.iter().find_map(|(windows, zones)| {
        if windows.eq_ignore_ascii_case(name) {
            return zones.first().copied();
        }
        zones
            .iter()
            .copied()
            .find(|zone| zone.eq_ignore_ascii_case(name))
    })
}

/// Whether an event in the zone `own` comes back from Exchange in the zone
/// `theirs`: `Europe/Amsterdam` as `Europe/Berlin`, and a zone Exchange has no
/// name for, which is sent as UTC, as UTC.
pub fn same_zone(own: &str, theirs: &str) -> bool {
    own.eq_ignore_ascii_case(theirs)
        || windows_zone(own).unwrap_or("UTC") == windows_zone(theirs).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zones_translate_both_ways() {
        assert_eq!(
            windows_zone("Europe/Amsterdam"),
            Some("W. Europe Standard Time")
        );
        assert_eq!(windows_zone("Mars/Base"), None);
        assert_eq!(iana_zone("Romance Standard Time"), Some("Europe/Paris"));
        assert_eq!(iana_zone("Europe/Amsterdam"), Some("Europe/Amsterdam"));
        assert_eq!(iana_zone("tzone://Microsoft/Custom"), None);
        assert!(same_zone("Europe/Amsterdam", "Europe/Berlin"));
        assert!(!same_zone("Europe/Amsterdam", "Europe/London"));
        assert!(!same_zone("Mars/Base", "Mars/Other"));
        assert!(same_zone("Asia/Tehran", "UTC"));
        assert!(!same_zone("Europe/Amsterdam", "UTC"));
    }

    #[test]
    fn every_listed_zone_exists() {
        // Old spellings are only names to look up: newer time zone packages
        // leave them out.
        let old = ["Europe/Kiev", "Asia/Calcutta", "America/Buenos_Aires"];
        for (_, zones) in ZONES {
            assert!(!old.contains(&zones[0]), "{}", zones[0]);
        }
        let zones = ZONES.iter().flat_map(|(_, zones)| *zones);
        for zone in zones.filter(|zone| !old.contains(zone)) {
            assert!(jiff::tz::TimeZone::get(zone).is_ok(), "{zone}");
        }
    }
}
