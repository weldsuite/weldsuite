//! What the routes take (`insightReportInputSchema`,
//! `insightChartInputSchema`) and the checks on a chart's metric.

use serde_json::{Map, Value};
use weldsuite_analytics::{AnalyticsError, RangeKey};
use weldsuite_insights_domain::App;
use weldsuite_kit::ApiError;
use weldsuite_kit::validation::{Field, Issues, Number, Presence, Text};

/// How a chart is drawn (`INSIGHT_CHART_TYPES`).
const CHART_TYPES: [&str; 9] = [
    "number",
    "line-chart",
    "area-chart",
    "bar-multiple",
    "bar-mixed",
    "pie-label",
    "pie-donut",
    "radar-lines",
    "radial-simple",
];

/// `groupBy` of a chart that only has its metric's total.
const NO_GROUPING: &str = "none";

/// The longest title the column holds.
const MAX_TITLE: usize = 255;

const COPY_SUFFIX: &str = " (Copy)";

#[derive(Debug, Default)]
pub(crate) struct ReportInput {
    pub(crate) title: Option<String>,
    pub(crate) description: Option<String>,
}

#[derive(Debug)]
#[allow(
    clippy::struct_excessive_bools,
    reason = "the chart's four drawing switches"
)]
pub(crate) struct ChartInput {
    pub(crate) title: String,
    pub(crate) description: Option<String>,
    pub(crate) chart_type: String,
    pub(crate) entity: String,
    pub(crate) metric: String,
    pub(crate) time_range: String,
    pub(crate) group_by: String,
    pub(crate) sort_order: String,
    pub(crate) limit: Option<i32>,
    pub(crate) compare_with: Option<String>,
    pub(crate) color: String,
    pub(crate) smooth_curve: bool,
    pub(crate) fill_area: bool,
    pub(crate) show_data_labels: bool,
    pub(crate) show_legend: bool,
}

/// A report's fields; `partial` (an update) requires none.
pub(crate) fn read_report(
    issues: &mut Issues,
    fields: &Map<String, Value>,
    partial: bool,
) -> ReportInput {
    let presence = if partial {
        Presence::Optional
    } else {
        Presence::Required
    };
    ReportInput {
        title: issues
            .text_with(
                fields,
                "title",
                presence,
                Text::trimmed(Some(1), Some(MAX_TITLE)),
            )
            .into_option(),
        description: issues
            .text(fields, "description", Presence::Optional, None, Some(2000))
            .into_option(),
    }
}

fn is_colour(text: &str) -> bool {
    text.strip_prefix('#')
        .is_some_and(|hex| hex.len() == 6 && hex.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// The whole chart but its place: every field but `description` is required.
pub(crate) fn read_chart(issues: &mut Issues, f: &Map<String, Value>) -> ChartInput {
    let required = |issues: &mut Issues, key: &str, max: usize| {
        issues
            .text(f, key, Presence::Required, Some(1), Some(max))
            .into_option()
            .unwrap_or_default()
    };
    let title = issues
        .text_with(
            f,
            "title",
            Presence::Required,
            Text::trimmed(Some(1), Some(MAX_TITLE)),
        )
        .into_option()
        .unwrap_or_default();
    let description = issues
        .text(f, "description", Presence::Optional, None, Some(2000))
        .into_option();
    let chart_type = issues
        .choice(f, "chartType", Presence::Required, &CHART_TYPES)
        .into_option()
        .unwrap_or_default();
    let entity = required(issues, "entity", 50);
    let metric = required(issues, "metric", 100);
    let time_range = required(issues, "timeRange", 50);
    let group_by = required(issues, "groupBy", 50);
    let sort_order = issues
        .choice(f, "sortOrder", Presence::Required, &["asc", "desc"])
        .into_option()
        .unwrap_or_default();
    // `.nullable()`: the key is there, `null` for none.
    let limit = match issues.whole_number(
        f,
        "limit",
        Presence::Nullable,
        Number {
            coerce: false,
            int: true,
            min: Some(1.0),
            max: Some(100.0),
        },
    ) {
        Field::Set(limit) => i32::try_from(limit).ok(),
        Field::Null | Field::Absent => None,
    };
    let compare_with = issues
        .choice(f, "compareWith", Presence::Nullable, &["previous_period"])
        .into_option();
    let color = issues
        .pattern(
            f,
            "color",
            Presence::Required,
            None,
            None,
            is_colour,
            "Invalid",
        )
        .into_option()
        .unwrap_or_default();
    let mut switch = |key: &str| {
        issues
            .boolean(f, key, Presence::Required)
            .into_option()
            .unwrap_or_default()
    };
    ChartInput {
        title,
        description,
        chart_type,
        entity,
        metric,
        time_range,
        group_by,
        sort_order,
        limit,
        compare_with,
        color,
        smooth_curve: switch("smoothCurve"),
        fill_area: switch("fillArea"),
        show_data_labels: switch("showDataLabels"),
        show_legend: switch("showLegend"),
    }
}

/// `insightLayoutSchema`, unknown keys dropped.
fn read_layout(issues: &mut Issues, fields: &Map<String, Value>) -> Value {
    let mut layout = Map::new();
    for (key, presence) in [
        ("x", Presence::Required),
        ("y", Presence::Required),
        ("w", Presence::Required),
        ("h", Presence::Required),
        ("minW", Presence::Optional),
        ("minH", Presence::Optional),
    ] {
        if let Field::Set(_) = issues.number(fields, key, presence, Number::default())
            && let Some(value) = fields.get(key)
        {
            layout.insert(key.to_owned(), value.clone());
        }
    }
    Value::Object(layout)
}

/// `{ layouts: [{ chartId, layout }] }`.
pub(crate) fn read_layouts(issues: &mut Issues, f: &Map<String, Value>) -> Vec<(String, Value)> {
    issues
        .list(
            f,
            "layouts",
            Presence::Required,
            None,
            None,
            |issues, item| {
                let fields = issues.object(item)?;
                let chart = issues.text(fields, "chartId", Presence::Required, None, None);
                let layout = issues.nested(fields, "layout", Presence::Required, read_layout);
                match (chart, layout) {
                    (Field::Set(chart), Field::Set(layout)) => Some((chart, layout)),
                    _ => None,
                }
            },
        )
        .into_option()
        .unwrap_or_default()
}

/// A stored layout as the API gives it: `null` until the chart has a place.
pub(crate) fn present_layout(layout: &Value) -> Value {
    let placed = ["x", "y", "w", "h"]
        .iter()
        .all(|key| layout.get(key).is_some_and(Value::is_number));
    if placed { layout.clone() } else { Value::Null }
}

/// `title` + " (Copy)", cut to fit the column.
pub(crate) fn copy_title(title: &str) -> String {
    let kept: String = title.chars().take(MAX_TITLE - COPY_SUFFIX.len()).collect();
    format!("{kept}{COPY_SUFFIX}")
}

/// What a chart asks for exists and may be read: the range, the app, the
/// metric in its catalogue and how it is grouped.
pub(crate) fn check_chart(
    entity: &str,
    metric: &str,
    group_by: &str,
    time_range: &str,
    may_read: impl FnOnce(App) -> bool,
) -> Result<(), ApiError> {
    // The parser trims and reads nothing as the default; a chart says which.
    if time_range.is_empty() || time_range.trim() != time_range {
        return Err(AnalyticsError::BadRange.into_api_error());
    }
    RangeKey::parse(Some(time_range)).map_err(AnalyticsError::into_api_error)?;
    let Some(app) = App::ALL.into_iter().find(|app| app.code() == entity) else {
        let known: Vec<&str> = App::ALL.iter().map(|app| app.code()).collect();
        return Err(ApiError::bad_request(format!(
            "Unknown app {entity}; analytics covers {}",
            known.join(", ")
        )));
    };
    if !may_read(app) {
        return Err(ApiError::forbidden());
    }
    let catalogue = app.catalogue();
    let Some(spec) = catalogue
        .as_array()
        .and_then(|metrics| metrics.iter().find(|spec| spec["id"] == metric))
    else {
        return Err(AnalyticsError::UnknownMetric(metric.to_owned()).into_api_error());
    };
    let groups = |key: &str| {
        spec[key]
            .as_array()
            .is_some_and(|names| names.iter().any(|name| name == group_by))
    };
    if group_by == NO_GROUPING || groups("buckets") || groups("dimensions") {
        Ok(())
    } else {
        Err(AnalyticsError::BadGrouping {
            metric: metric.to_owned(),
            group_by: group_by.to_owned(),
        }
        .into_api_error())
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn chart() -> Value {
        json!({
            "title": " Won ",
            "chartType": "line-chart",
            "entity": "weldcrm",
            "metric": "crm.won_value",
            "timeRange": "last_30_days",
            "groupBy": "week",
            "sortOrder": "asc",
            "limit": null,
            "compareWith": null,
            "color": "#3B82f6",
            "smoothCurve": true,
            "fillArea": false,
            "showDataLabels": false,
            "showLegend": true,
        })
    }

    fn read(body: &Value) -> Option<ChartInput> {
        let mut issues = Issues::default();
        let input = issues
            .object(body)
            .map(|fields| read_chart(&mut issues, fields));
        issues.finish().ok().and(input)
    }

    #[test]
    fn a_whole_chart_is_read() {
        let input = read(&chart()).expect("valid");
        assert_eq!(input.title, "Won");
        assert_eq!(input.limit, None);
        assert_eq!(input.compare_with, None);
        assert!(input.show_legend && !input.fill_area);
    }

    #[test]
    fn a_wrong_field_is_refused() {
        for (key, value) in [
            ("title", json!("  ")),
            ("chartType", json!("bubble")),
            ("color", json!("blue")),
            ("color", json!("#12345")),
            ("limit", json!(0)),
            ("limit", json!(101)),
            ("limit", json!(1.5)),
            ("groupBy", json!("x".repeat(51))),
            ("sortOrder", json!("up")),
            ("compareWith", json!("last_year")),
            ("showLegend", json!("yes")),
        ] {
            let mut body = chart();
            body[key] = value.clone();
            assert!(read(&body).is_none(), "{key}: {value}");
        }
        let mut body = chart();
        body.as_object_mut().expect("object").remove("limit");
        assert!(read(&body).is_none(), "limit is nullable, not optional");
    }

    fn check(entity: &str, metric: &str, group_by: &str, range: &str) -> Result<(), String> {
        check_chart(entity, metric, group_by, range, |app| app != App::Mail)
            .map_err(|error| error.code().to_owned())
    }

    /// The first metric of `app`'s catalogue with a dimension.
    fn with_dimension(app: App) -> (String, String) {
        app.catalogue()
            .as_array()
            .expect("metrics")
            .iter()
            .find_map(|spec| {
                let dimension = spec["dimensions"].get(0)?.as_str()?;
                Some((spec["id"].as_str()?.to_owned(), dimension.to_owned()))
            })
            .expect("a metric with a dimension")
    }

    #[test]
    fn a_chart_asks_for_what_the_catalogue_has() {
        let (metric, dimension) = with_dimension(App::Crm);
        let range = "2026-01-01..2026-02-01";
        assert_eq!(check("weldcrm", &metric, "none", "last_30_days"), Ok(()));
        assert_eq!(check("weldcrm", &metric, &dimension, range), Ok(()));
        let refused = |code: &str| Err::<(), _>(code.to_owned());
        assert_eq!(
            check("weldcrm", &metric, "none", "last_decade"),
            refused("BAD_RANGE")
        );
        assert_eq!(check("weldcrm", &metric, "none", ""), refused("BAD_RANGE"));
        assert_eq!(
            check("crm", &metric, "none", "today"),
            refused("BAD_REQUEST")
        );
        assert_eq!(
            check("weldcrm", "crm.nothing", "none", "today"),
            refused("UNKNOWN_METRIC")
        );
        assert_eq!(
            check("weldcrm", &metric, "colour", "today"),
            refused("BAD_GROUPING")
        );
        assert_eq!(
            check("weldmail", "mail.anything", "none", "today"),
            refused("FORBIDDEN")
        );
    }

    #[test]
    fn a_chart_without_a_place_has_no_layout() {
        assert_eq!(present_layout(&Value::Null), Value::Null);
        assert_eq!(present_layout(&json!({})), Value::Null);
        let placed = json!({ "x": 0, "y": 0, "w": 6, "h": 4, "minW": 3 });
        assert_eq!(present_layout(&placed), placed);
    }

    #[test]
    fn a_copys_title_fits_the_column() {
        assert_eq!(copy_title("Sales"), "Sales (Copy)");
        let long = copy_title(&"é".repeat(300));
        assert_eq!(long.chars().count(), MAX_TITLE);
        assert!(long.ends_with(COPY_SUFFIX));
    }
}
