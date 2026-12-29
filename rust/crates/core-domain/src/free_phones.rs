//! The mobile numbers behind Free workspaces of people who signed up with an
//! address of ours ([`crate::personal_addresses`]). Such an address costs
//! nothing and proves nothing, so they prove a phone instead: one number,
//! one person (`free_phone_numbers`).
//!
//! Which numbers count is [`mobile`]: mobile numbers of the countries we
//! text to, so no code is ever sent to a premium or landline number.

use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::OnConflict;
use sea_orm::{ColumnTrait, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use weldsuite_schema::master::free_phone_numbers::{self, Column};

/// A country codes are texted to.
struct Country {
    iso: &'static str,
    calling_code: &'static str,
    /// Whether a number is written with a leading 0 at home.
    trunk_zero: bool,
    /// How mobile numbers start, after the calling code.
    mobile: &'static [&'static str],
    /// How many digits they have, after the calling code.
    digits: std::ops::RangeInclusive<usize>,
}

const COUNTRIES: &[Country] = &[
    Country {
        iso: "NL",
        calling_code: "31",
        trunk_zero: true,
        mobile: &["61", "62", "63", "64", "65", "68"],
        digits: 9..=9,
    },
    Country {
        iso: "BE",
        calling_code: "32",
        trunk_zero: true,
        mobile: &["45", "46", "47", "48", "49"],
        digits: 9..=9,
    },
    Country {
        iso: "DE",
        calling_code: "49",
        trunk_zero: true,
        mobile: &["15", "16", "17"],
        digits: 10..=11,
    },
    Country {
        iso: "FR",
        calling_code: "33",
        trunk_zero: true,
        mobile: &["6", "73", "74", "75", "76", "77", "78", "79"],
        digits: 9..=9,
    },
    Country {
        iso: "ES",
        calling_code: "34",
        trunk_zero: false,
        mobile: &["6", "71", "72", "73", "74"],
        digits: 9..=9,
    },
];

/// The countries codes are texted to, as ISO codes.
pub fn countries() -> Vec<&'static str> {
    COUNTRIES.iter().map(|country| country.iso).collect()
}

/// The mobile number as typed, as E.164 digits without the `+`. One written
/// with its calling code (`+31 6…`, `0031 6…`) is read as such; any other is
/// a number of `country`. `None` when it isn't a mobile number of a country
/// we text to.
pub fn mobile(country: &str, typed: &str) -> Option<String> {
    let typed = typed.trim();
    if typed
        .chars()
        .any(|c| !(c.is_ascii_digit() || c.is_whitespace() || "+-./()".contains(c)))
    {
        return None;
    }
    let digits: String = typed.chars().filter(char::is_ascii_digit).collect();
    let international = if typed.starts_with('+') {
        Some(digits.as_str())
    } else {
        digits.strip_prefix("00")
    };
    let (country, national) = match international {
        Some(digits) => COUNTRIES.iter().find_map(|country| {
            digits
                .strip_prefix(country.calling_code)
                .map(|rest| (country, rest))
        })?,
        None => (
            COUNTRIES.iter().find(|one| one.iso == country)?,
            digits.as_str(),
        ),
    };
    let national = if country.trunk_zero {
        national.strip_prefix('0').unwrap_or(national)
    } else {
        national
    };
    (country.digits.contains(&national.len())
        && country
            .mobile
            .iter()
            .any(|start| national.starts_with(start)))
    .then(|| format!("{}{national}", country.calling_code))
}

/// Whether the person has proved a number already.
///
/// # Errors
///
/// When the database can't be read.
pub async fn has_one(db: &impl ConnectionTrait, user_id: &str) -> Result<bool, DbErr> {
    let found: Option<String> = free_phone_numbers::Entity::find()
        .select_only()
        .column(Column::UserId)
        .filter(Column::UserId.eq(user_id))
        .into_tuple()
        .one(db)
        .await?;
    Ok(found.is_some())
}

/// Keeps the proved number (its hash) as the person's; `false` when it is
/// somebody else's.
///
/// # Errors
///
/// When the database can't be written.
pub async fn claim(
    db: &impl ConnectionTrait,
    number_hash: &str,
    user_id: &str,
) -> Result<bool, DbErr> {
    let added = free_phone_numbers::Entity::insert(free_phone_numbers::ActiveModel {
        number_hash: Set(number_hash.to_owned()),
        user_id: Set(user_id.to_owned()),
        ..Default::default()
    })
    // Either unique: the number, or the person.
    .on_conflict(OnConflict::new().do_nothing().to_owned())
    .exec_without_returning(db)
    .await?;
    if added > 0 {
        return Ok(true);
    }
    has_one(db, user_id).await
}

/// Forgets the person's number: their account is deleted.
///
/// # Errors
///
/// When the database can't be written.
pub async fn release(db: &impl ConnectionTrait, user_id: &str) -> Result<(), DbErr> {
    free_phone_numbers::Entity::delete_many()
        .filter(Column::UserId.eq(user_id))
        .exec(db)
        .await
        .map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mobile_numbers_are_read_however_they_are_written() {
        for (country, typed, number) in [
            ("NL", "06 12345678", "31612345678"),
            ("NL", "+31 (0)6 1234 5678", "31612345678"),
            ("NL", "0031612345678", "31612345678"),
            ("NL", "612345678", "31612345678"),
            ("BE", "0470 12 34 56", "32470123456"),
            // The calling code wins over the country chosen.
            ("NL", "+32 470/12.34.56", "32470123456"),
            ("DE", "0151 23456789", "4915123456789"),
            ("DE", "0176-1234567", "491761234567"),
            ("FR", "07 81 23 45 67", "33781234567"),
            ("ES", "612 345 678", "34612345678"),
        ] {
            assert_eq!(mobile(country, typed).as_deref(), Some(number), "{typed}");
        }
    }

    #[test]
    fn nothing_but_a_mobile_number_of_these_countries_counts() {
        for (country, typed) in [
            ("NL", ""),
            ("NL", "020 1234567"),
            ("NL", "0900 1234567"),
            // Pagers, and machines.
            ("NL", "066 1234567"),
            ("NL", "0970 12345678"),
            ("NL", "06 1234567"),
            ("NL", "06 123456789"),
            ("NL", "call me"),
            ("FR", "0700 123456"),
            ("ES", "+34 701 234 567"),
            ("NL", "+44 7700 900123"),
            ("GB", "07700 900123"),
            ("NL", "+1 900 555 0100"),
        ] {
            assert_eq!(mobile(country, typed), None, "{typed}");
        }
    }
}
