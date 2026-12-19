//! The workspace's time zone (`workspace_settings.timezone`), which every
//! range and bucket is cut in (plans/app-analytics.md, decision 12).

use jiff::tz::TimeZone;
use sea_orm::{DbErr, EntityTrait, QuerySelect};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::workspace_settings;

/// The zone a name stands for, else UTC (an unset or unknown name).
pub fn zone_of(name: Option<&str>) -> TimeZone {
    name.map(str::trim)
        .filter(|name| !name.is_empty())
        .and_then(|name| TimeZone::get(name).ok())
        .unwrap_or(TimeZone::UTC)
}

/// The zone's IANA name (`Europe/Amsterdam`), `UTC` for UTC or a zone
/// without one.
pub fn zone_name(zone: &TimeZone) -> &str {
    zone.iana_name().unwrap_or("UTC")
}

/// The workspace's zone, read from its tenant database; UTC when it set none.
pub async fn workspace_time_zone(db: &PgPool) -> Result<TimeZone, DbErr> {
    let name: Option<Option<String>> = workspace_settings::Entity::find()
        .select_only()
        .column(workspace_settings::Column::Timezone)
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(zone_of(name.flatten().as_deref()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_unknown_or_empty_zone_is_utc() {
        assert_eq!(zone_name(&zone_of(None)), "UTC");
        assert_eq!(zone_name(&zone_of(Some("  "))), "UTC");
        assert_eq!(zone_name(&zone_of(Some("Mars/Olympus_Mons"))), "UTC");
        assert_eq!(
            zone_name(&zone_of(Some("Europe/Amsterdam"))),
            "Europe/Amsterdam"
        );
    }
}
