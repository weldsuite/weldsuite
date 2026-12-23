//! What a message to the Belastingdienst says besides its amounts: under
//! which omzetbelastingnummer, from which software, when, under which
//! reference, and whether the Belastingdienst takes it yet.
//!
//! A sole trader's omzetbelastingnummer contains their BSN. It is stored
//! sealed like the SSN of a US sole proprietor (`ssnEncrypted`), so the copy
//! of a message a filing keeps masks it, and a download only shows it to
//! members with `tax_ids:reveal`, logged as a reveal.

use sea_orm::ActiveValue::Set;
use sea_orm::EntityTrait;
use serde_json::Value;
use weldsuite_books_domain::http::{BooksState, Caller, Refusal};
use weldsuite_books_domain::js;
use weldsuite_books_domain::jurisdictions::nl::validate_omzetbelastingnummer;
use weldsuite_db::orm;
use weldsuite_digipoort::{fiscal_number, software_relation_number};
use weldsuite_kit::{generate_id, id::BASE36_LOWER, random_string};
use weldsuite_schema::tenant::tax_id_reveals;

use crate::nl::{MessageHeader, has_taxonomy};
use crate::vat_returns::btw_number;

const NO_NUMBER: &str = "VAT/BTW number is not configured on this entity";

const NO_SOFTWARE_NUMBER: &str = "Filing through Digipoort is not set up completely: the server has no software relation number (NL_SOFTWARE_RELATION_NUMBER). File in Mijn Belastingdienst Zakelijk and mark it as filed.";

const NOT_AN_OMZETBELASTINGNUMMER: &str = "The Belastingdienst does not know this entity's VAT number as an omzetbelastingnummer. Sole traders file under the omzetbelastingnummer from their letter, not under their VAT ID: add it to the entity's tax identifiers. Otherwise, correct the VAT number.";

const OTHER_YEAR: &str = "A period of this year can't be sent through Digipoort. File it in Mijn Belastingdienst Zakelijk, then mark it as filed.";

const SUPPLETIE_TOO_EARLY: &str =
    "A correction (suppletie) can only be filed after its period has ended.";

/// What stands for the digits of a sealed number.
const MASK: &str = "*********";

/// `***…B01` for `123456782B01`.
fn masked(number: &str) -> String {
    format!("{MASK}{}", number.get(9..).unwrap_or_default())
}

/// The Dutch wall clock.
pub(crate) struct Clock {
    /// `YYYY-MM-DD`.
    pub day: String,
    /// `YYYYMMDDhhmm`, a message's `DateTimeCreation`.
    pub stamp: String,
}

pub(crate) fn dutch_clock(now_ms: i64) -> Clock {
    let zone = jiff::tz::TimeZone::get("Europe/Amsterdam").unwrap_or(jiff::tz::TimeZone::UTC);
    let at = jiff::Timestamp::from_millisecond(now_ms)
        .unwrap_or(jiff::Timestamp::UNIX_EPOCH)
        .to_zoned(zone);
    Clock {
        day: at.strftime("%Y-%m-%d").to_string(),
        stamp: at.strftime("%Y%m%d%H%M").to_string(),
    }
}

/// The omzetbelastingnummer an entity files under, without "NL", and whether
/// it is a sole trader's sealed one. Else it is the VAT number.
fn filing_number(
    caller: &Caller,
    state: &BooksState,
    entity: &Value,
) -> Result<Option<(String, bool)>, Refusal> {
    let field = |key: &str| {
        entity
            .get(key)
            .and_then(Value::as_str)
            .filter(|value| !value.is_empty())
    };
    let dutch = field("jurisdictionCode").is_some_and(|code| code.eq_ignore_ascii_case("NL"));
    if dutch && let Some(sealed) = field("ssnEncrypted") {
        let number = weldsuite_db::decrypt_field(sealed, &caller.keyring(state))
            .map_err(|error| Refusal::Internal(error.to_string()))?;
        return Ok(Some((fiscal_number(&number), true)));
    }
    Ok(btw_number(entity).map(|number| (fiscal_number(&number), false)))
}

/// One message in the making.
pub(crate) struct Message {
    /// The omzetbelastingnummer without "NL".
    pub number: String,
    sealed: bool,
    software_number: Option<String>,
    /// Ours, new for every message: a filing sent again after a refusal is
    /// another message.
    pub reference: String,
    clock: Clock,
}

impl Message {
    /// A message of `entity`, its reference starting with `kind` (`OB`,
    /// `SUP` or `ICP`).
    pub(crate) fn of(
        caller: &Caller,
        state: &BooksState,
        entity: &Value,
        kind: &str,
    ) -> Result<Self, Refusal> {
        let Some((number, sealed)) = filing_number(caller, state, entity)? else {
            return Err(Refusal::bad_request(NO_NUMBER));
        };
        Ok(Self {
            number,
            sealed,
            software_number: software_relation_number(
                caller.env(state, "NL_SOFTWARE_RELATION_NUMBER"),
            ),
            reference: format!("{kind}-{}", random_string(16, BASE36_LOWER)),
            clock: dutch_clock(caller.now_ms()),
        })
    }

    pub(crate) fn header(&self) -> MessageHeader<'_> {
        MessageHeader {
            number: &self.number,
            software_number: self.software_number.as_deref(),
            reference: &self.reference,
            created: &self.clock.stamp,
        }
    }

    /// The day it is in the Netherlands.
    pub(crate) fn today(&self) -> &str {
        &self.clock.day
    }

    /// The number as the filing's records may show it.
    pub(crate) fn shown_number(&self) -> String {
        if self.sealed {
            masked(&self.number)
        } else {
            self.number.clone()
        }
    }

    /// The copy of the message a filing keeps.
    pub(crate) fn kept(&self, xml: &str) -> String {
        if self.sealed {
            xml.replace(&self.number, &masked(&self.number))
        } else {
            xml.to_owned()
        }
    }

    /// Whether Digipoort can take a message of the period: checked before
    /// sending, so a refusal says what to do.
    pub(crate) fn check_delivery(&self, period_start: &str) -> Result<(), Refusal> {
        if self.software_number.is_none() {
            return Err(Refusal::unavailable(NO_SOFTWARE_NUMBER));
        }
        if !validate_omzetbelastingnummer(&self.number).valid {
            return Err(Refusal::bad_request(NOT_AN_OMZETBELASTINGNUMMER));
        }
        if !has_taxonomy(period_start) {
            return Err(Refusal::bad_request(OTHER_YEAR));
        }
        Ok(())
    }
}

/// Whether the Belastingdienst takes the return on `today`: an aangifte from
/// the 24th of its period's last month, a suppletie once the period is over.
/// Days are `YYYY-MM-DD`.
pub(crate) fn check_filing_day(
    suppletie: bool,
    period_end: &str,
    today: &str,
) -> Result<(), String> {
    if suppletie {
        return if today > period_end {
            Ok(())
        } else {
            Err(SUPPLETIE_TOO_EARLY.to_owned())
        };
    }
    let from = format!("{}-24", js::slice_utf16(period_end, 7));
    if today < from.as_str() {
        return Err(format!(
            "The Belastingdienst takes the BTW-aangifte of this period from {from}."
        ));
    }
    Ok(())
}

/// The file a member downloads: a sealed number in full only for a member
/// who may see it, logged as a reveal; masked for anyone else. `xml` is the
/// kept copy, or a message just written.
pub(crate) async fn downloadable(
    caller: &Caller,
    state: &BooksState,
    entity: Option<&Value>,
    xml: String,
) -> Result<String, Refusal> {
    let Some(entity) = entity else {
        return Ok(xml);
    };
    let Some((number, true)) = filing_number(caller, state, entity)? else {
        return Ok(xml);
    };
    let xml = xml.replace(&number, &masked(&number));
    if !caller.can("tax_ids:reveal") {
        return Ok(xml);
    }
    let id = entity
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    // No log row, no reveal.
    tax_id_reveals::Entity::insert(tax_id_reveals::ActiveModel {
        id: Set(generate_id("tir")),
        entity_id: Set(Some(id.clone())),
        subject_type: Set("entity".to_owned()),
        subject_id: Set(id),
        field: Set("ssn".to_owned()),
        revealed_by: Set(caller.user_id.clone()),
        reason: Set(Some("Download of a VAT message".to_owned())),
        ..Default::default()
    })
    .exec_without_returning(&orm(&caller.db))
    .await?;
    Ok(xml.replace(&masked(&number), &number))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn message(number: &str, sealed: bool, software_number: Option<&str>) -> Message {
        Message {
            number: number.into(),
            sealed,
            software_number: software_number.map(str::to_owned),
            reference: "OB-0123456789abcdef".into(),
            clock: dutch_clock(0),
        }
    }

    #[test]
    fn reads_the_dutch_clock() {
        // 22:30 UTC is after midnight in the Dutch summer, not in winter.
        let summer = dutch_clock(1_782_340_200_000);
        assert_eq!(
            (summer.day.as_str(), summer.stamp.as_str()),
            ("2026-06-25", "202606250030")
        );
        let winter = dutch_clock(1_798_151_400_000);
        assert_eq!(
            (winter.day.as_str(), winter.stamp.as_str()),
            ("2026-12-24", "202612242330")
        );
    }

    #[test]
    fn checks_what_a_delivery_needs() {
        let start = "2026-10-01T00:00:00.000Z";
        let software = Some("SWO12345");
        assert!(
            message("123456782B01", false, software)
                .check_delivery(start)
                .is_ok()
        );
        assert!(
            message("123456782B01", false, None)
                .check_delivery(start)
                .is_err()
        );
        // A sole trader's btw-id is no omzetbelastingnummer.
        assert!(
            message("123456789B01", false, software)
                .check_delivery(start)
                .is_err()
        );
        assert!(
            message("123456782B01", false, software)
                .check_delivery("2025-10-01T00:00:00.000Z")
                .is_err()
        );
    }

    #[test]
    fn keeps_a_sealed_number_masked() {
        let xml = "<id>123456782B01</id>";
        assert_eq!(message("123456782B01", false, None).kept(xml), xml);
        let sealed = message("123456782B01", true, None);
        assert_eq!(sealed.kept(xml), "<id>*********B01</id>");
        assert_eq!(sealed.shown_number(), "*********B01");
    }

    #[test]
    fn knows_when_a_return_can_be_filed() {
        let aangifte = |today| check_filing_day(false, "2026-12-31", today);
        assert_eq!(
            aangifte("2026-12-23"),
            Err(
                "The Belastingdienst takes the BTW-aangifte of this period from 2026-12-24."
                    .to_owned()
            )
        );
        assert!(aangifte("2026-12-24").is_ok());
        assert!(aangifte("2027-01-15").is_ok());
        let suppletie = |today| check_filing_day(true, "2026-12-31", today);
        assert!(suppletie("2026-12-31").is_err());
        assert!(suppletie("2027-01-01").is_ok());
    }
}
