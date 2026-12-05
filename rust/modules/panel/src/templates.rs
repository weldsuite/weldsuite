//! The built-in dashboards (`services/dashboard-templates.ts`):
//! `GET /dashboards/templates` lists them and `POST /dashboards/from-template`
//! creates the dashboard with a new report per report tile. Names and texts
//! come in English and Dutch, picked by the request's locale.
//!
//! A template report may list more than one spec: the first the query schema
//! accepts is used, so a template can prefer a richer report kind and still
//! work where the schema does not have it.

use serde_json::{Map, Value, json};

use weldsuite_i18n::Locale;

use crate::saved::report_spec;

/// `PANEL_TEMPLATE_LOCALES`: the languages a template may be asked for in
/// (the request's `locale` is validated against them). A language with no
/// text for a template reads it in English (`rust/catalogs/i18n`).
pub(crate) const LOCALES: &[&str] = &["en", "nl", "es", "fr"];

/// A text by its key in the `panel.templates` strings, read in the
/// language asked for.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Localized {
    key: &'static str,
}

impl Localized {
    pub(crate) fn get(&self, locale: &str) -> &'static str {
        let locale = Locale::parse(locale).unwrap_or_default();
        weldsuite_i18n::t(locale, self.key)
    }
}

const fn texts(key: &'static str) -> Localized {
    Localized { key }
}

/// A tile's place on the grid.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Layout {
    x: u32,
    y: u32,
    w: u32,
    h: u32,
}

impl Layout {
    pub(crate) fn to_json(self) -> Value {
        json!({ "x": self.x, "y": self.y, "w": self.w, "h": self.h })
    }
}

const fn layout(x: u32, y: u32, w: u32, h: u32) -> Layout {
    Layout { x, y, w, h }
}

/// A template report: its name and its specs (without the project), in
/// order of preference.
#[derive(Debug, Clone)]
pub(crate) struct TemplateReport {
    pub(crate) name: Localized,
    specs: Vec<Value>,
}

/// A template's tile.
#[derive(Debug, Clone)]
pub(crate) enum TemplateTile {
    Report {
        report: TemplateReport,
        layout: Layout,
    },
    Text {
        text: Localized,
        layout: Layout,
    },
}

/// `DashboardTemplate`.
#[derive(Debug, Clone)]
pub(crate) struct Template {
    pub(crate) id: &'static str,
    pub(crate) name: Localized,
    pub(crate) description: Localized,
    pub(crate) tiles: Vec<TemplateTile>,
}

const PAGEVIEW: &str = "$pageview";

fn range30() -> Value {
    json!({ "preset": "30d" })
}

fn range90() -> Value {
    json!({ "preset": "90d" })
}

/// `trends(series, extra)`.
fn trends(series: Value, extra: Value) -> Value {
    let mut spec = json!({ "kind": "trends", "dateRange": range30(), "interval": "day" });
    spec["series"] = series;
    if let (Some(spec), Value::Object(extra)) = (spec.as_object_mut(), extra) {
        spec.extend(extra);
    }
    spec
}

/// `byColumn(field, display, limit)`.
fn by_column(field: &str, display: &str) -> Value {
    trends(
        json!([{ "event": PAGEVIEW, "math": "unique_users", "label": "Visitors" }]),
        json!({ "breakdown": { "source": "column", "field": field, "limit": 10 }, "display": display }),
    )
}

/// `vital(metric, label)`: the p75 from the `vitals` kind, else the average
/// of the `$webvitals` events.
fn vital(metric: &str, label: &str) -> Vec<Value> {
    vec![
        json!({ "kind": "vitals", "dateRange": range30(), "metric": metric, "percentile": "p75", "interval": "day" }),
        trends(
            json!([{ "event": "$webvitals", "math": "avg", "property": format!("${metric}"), "label": label }]),
            json!({ "display": "line" }),
        ),
    ]
}

fn report(name: Localized, specs: Vec<Value>, at: Layout) -> TemplateTile {
    TemplateTile::Report {
        report: TemplateReport { name, specs },
        layout: at,
    }
}

fn text_tile(text: Localized, at: Layout) -> TemplateTile {
    TemplateTile::Text { text, layout: at }
}

fn website_overview() -> Template {
    Template {
        id: "website-overview",
        name: texts("panel.templates.websiteOverview"),
        description: texts("panel.templates.visitorsPageviewsTopPagesSources"),
        tiles: vec![
            text_tile(
                texts("panel.templates.websiteOverviewTheLast30"),
                layout(0, 0, 24, 2),
            ),
            report(
                texts("panel.templates.webAnalytics"),
                vec![
                    json!({ "kind": "web", "dateRange": range30(), "compare": true, "limit": 10 }),
                ],
                layout(0, 2, 24, 10),
            ),
            report(
                texts("panel.templates.visitorsAndPageviews"),
                vec![trends(
                    json!([
                        { "event": PAGEVIEW, "math": "unique_users", "label": "Visitors" },
                        { "event": PAGEVIEW, "math": "total", "label": "Pageviews" }
                    ]),
                    json!({ "display": "line", "compare": true }),
                )],
                layout(0, 12, 12, 6),
            ),
            report(
                texts("panel.templates.visits"),
                vec![trends(
                    json!([{ "event": PAGEVIEW, "math": "sessions", "label": "Visits" }]),
                    json!({ "display": "line", "compare": true }),
                )],
                layout(12, 12, 12, 6),
            ),
            report(
                texts("panel.templates.pathsFromTheFirstPage"),
                vec![json!({
                    "kind": "flows", "dateRange": range30(), "anchor": { "event": PAGEVIEW },
                    "direction": "after", "depth": 3, "scope": "pageviews", "limit": 20
                })],
                layout(0, 18, 24, 8),
            ),
        ],
    }
}

fn acquisition() -> Template {
    Template {
        id: "acquisition",
        name: texts("panel.templates.acquisition"),
        description: texts("panel.templates.whereVisitorsComeFromReferrers"),
        tiles: vec![
            text_tile(
                texts("panel.templates.acquisitionUniqueVisitorsPerSource"),
                layout(0, 0, 24, 2),
            ),
            report(
                texts("panel.templates.visitorsByReferrer"),
                vec![by_column("referrer_host", "bar")],
                layout(0, 2, 12, 7),
            ),
            report(
                texts("panel.templates.visitorsByUtmSource"),
                vec![by_column("utm_source", "bar")],
                layout(12, 2, 12, 7),
            ),
            report(
                texts("panel.templates.visitorsByCampaign"),
                vec![by_column("utm_campaign", "table")],
                layout(0, 9, 12, 7),
            ),
            report(
                texts("panel.templates.visitorsByCountry"),
                vec![by_column("country", "table")],
                layout(12, 9, 12, 7),
            ),
        ],
    }
}

fn product_health() -> Template {
    Template {
        id: "product-health",
        name: texts("panel.templates.productHealth"),
        description: texts("panel.templates.dailyAndWeeklyActiveUsers"),
        tiles: vec![
            report(
                texts("panel.templates.dailyActiveUsers"),
                vec![trends(
                    json!([{ "event": PAGEVIEW, "math": "unique_users", "label": "DAU" }]),
                    json!({ "display": "line" }),
                )],
                layout(0, 0, 12, 6),
            ),
            report(
                texts("panel.templates.weeklyActiveUsers"),
                vec![json!({
                    "kind": "trends", "dateRange": range90(), "interval": "week",
                    "series": [{ "event": PAGEVIEW, "math": "unique_users", "label": "WAU" }],
                    "display": "line"
                })],
                layout(12, 0, 12, 6),
            ),
            report(
                texts("panel.templates.weeklyRetention"),
                vec![json!({
                    "kind": "retention", "dateRange": range90(), "firstEvent": PAGEVIEW,
                    "interval": "week", "periods": 8
                })],
                layout(0, 6, 24, 8),
            ),
            report(
                texts("panel.templates.errors"),
                vec![trends(
                    json!([{ "event": "$exception", "math": "total", "label": "Errors" }]),
                    json!({ "display": "bar" }),
                )],
                layout(0, 14, 12, 6),
            ),
            report(
                texts("panel.templates.rageAndDeadClicks"),
                vec![trends(
                    json!([
                        { "event": "$rageclick", "math": "total", "label": "Rage clicks" },
                        { "event": "$deadclick", "math": "total", "label": "Dead clicks" }
                    ]),
                    json!({ "display": "line" }),
                )],
                layout(12, 14, 12, 6),
            ),
        ],
    }
}

fn performance() -> Template {
    Template {
        id: "performance",
        name: texts("panel.templates.performance"),
        description: texts("panel.templates.coreWebVitalsFromReal"),
        tiles: vec![
            text_tile(
                texts("panel.templates.performanceGoodIsLcpUnder"),
                layout(0, 0, 24, 2),
            ),
            report(
                texts("panel.templates.largestContentfulPaint"),
                vital("lcp", "LCP (ms)"),
                layout(0, 2, 12, 6),
            ),
            report(
                texts("panel.templates.interactionToNextPaint"),
                vital("inp", "INP (ms)"),
                layout(12, 2, 12, 6),
            ),
            report(
                texts("panel.templates.cumulativeLayoutShift"),
                vital("cls", "CLS"),
                layout(0, 8, 12, 6),
            ),
            report(
                texts("panel.templates.timeToFirstByte"),
                vital("ttfb", "TTFB (ms)"),
                layout(12, 8, 12, 6),
            ),
        ],
    }
}

fn engagement() -> Template {
    Template {
        id: "engagement",
        name: texts("panel.templates.engagement"),
        description: texts("panel.templates.howOftenPeopleComeBack"),
        tiles: vec![
            report(
                texts("panel.templates.stickiness"),
                vec![
                    json!({
                        "kind": "stickiness", "dateRange": range30(), "event": PAGEVIEW,
                        "interval": "day", "measure": "intervals"
                    }),
                    trends(
                        json!([{ "event": PAGEVIEW, "math": "avg_per_user", "label": "Pageviews per user" }]),
                        json!({ "display": "line" }),
                    ),
                ],
                layout(0, 0, 12, 7),
            ),
            report(
                texts("panel.templates.userLifecycle"),
                vec![
                    json!({ "kind": "lifecycle", "dateRange": range90(), "event": PAGEVIEW, "interval": "week" }),
                    json!({
                        "kind": "trends", "dateRange": range90(), "interval": "week",
                        "series": [{ "event": PAGEVIEW, "math": "unique_users", "label": "Weekly users" }],
                        "display": "bar"
                    }),
                ],
                layout(12, 0, 12, 7),
            ),
            report(
                texts("panel.templates.retention"),
                vec![json!({
                    "kind": "retention", "dateRange": range90(), "firstEvent": PAGEVIEW,
                    "interval": "week", "periods": 8
                })],
                layout(0, 7, 24, 8),
            ),
        ],
    }
}

/// `DASHBOARD_TEMPLATES`, in their order.
pub(crate) fn templates() -> Vec<Template> {
    vec![
        website_overview(),
        acquisition(),
        product_health(),
        performance(),
        engagement(),
    ]
}

/// `findTemplate(id)`.
pub(crate) fn find_template(id: &str) -> Option<Template> {
    templates().into_iter().find(|template| template.id == id)
}

/// `templateLocale(explicit, acceptLanguage)`: the locale asked for, else
/// the first of `Accept-Language` there is a text for, else English.
pub(crate) fn template_locale(
    explicit: Option<&str>,
    accept_language: Option<&str>,
) -> &'static str {
    if let Some(explicit) = explicit
        && let Some(locale) = Locale::parse(explicit).filter(|l| LOCALES.contains(&l.as_str()))
    {
        return locale.as_str();
    }
    for part in accept_language.unwrap_or_default().split(',') {
        let base = part
            .split(';')
            .next()
            .map(weldsuite_panel_domain::js::trim)
            .unwrap_or_default()
            .to_lowercase();
        let base = base.split('-').next().unwrap_or_default();
        if let Some(locale) = Locale::parse(base).filter(|l| LOCALES.contains(&l.as_str())) {
            return locale.as_str();
        }
    }
    "en"
}

/// `templateReportSpec(report, projectId)`: the first of the report's specs
/// the query schema accepts, parsed; `None` when none does.
pub(crate) fn template_report_spec(
    report: &TemplateReport,
    project_id: &str,
) -> Option<Map<String, Value>> {
    report.specs.iter().find_map(|spec| {
        let mut spec = spec.clone();
        if let Some(object) = spec.as_object_mut() {
            object.insert("projectId".to_owned(), Value::String(project_id.to_owned()));
        }
        report_spec(&spec)
    })
}

/// `toTemplateDto(template, locale)`.
pub(crate) fn template_dto(template: &Template, locale: &str) -> Value {
    let tiles: Vec<Value> = template
        .tiles
        .iter()
        .map(|tile| match tile {
            TemplateTile::Text { text, layout } => json!({
                "kind": "text",
                "reportName": null,
                "reportKind": null,
                "text": text.get(locale),
                "layout": layout.to_json(),
            }),
            TemplateTile::Report { report, layout } => {
                let kind = template_report_spec(report, "pnp_template")
                    .and_then(|spec| spec.get("kind").cloned())
                    .unwrap_or(Value::Null);
                json!({
                    "kind": "report",
                    "reportName": report.name.get(locale),
                    "reportKind": kind,
                    "text": null,
                    "layout": layout.to_json(),
                })
            }
        })
        .collect();
    json!({
        "id": template.id,
        "name": template.name.get(locale),
        "description": template.description.get(locale),
        "tiles": tiles,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_template_yields_specs_the_schema_accepts() {
        let ids: Vec<&str> = templates().iter().map(|t| t.id).collect();
        assert_eq!(
            ids,
            [
                "website-overview",
                "acquisition",
                "product-health",
                "performance",
                "engagement"
            ]
        );
        for template in templates() {
            for tile in &template.tiles {
                if let TemplateTile::Report { report, .. } = tile {
                    assert!(
                        template_report_spec(report, "pnp_a").is_some(),
                        "{}: {}",
                        template.id,
                        report.name.get("en")
                    );
                }
            }
        }
    }

    #[test]
    fn the_locale_comes_from_the_request() {
        assert_eq!(template_locale(None, Some("nl-NL,nl;q=0.9,en;q=0.8")), "nl");
        assert_eq!(template_locale(None, Some("de-DE,fr;q=0.9")), "fr");
        assert_eq!(template_locale(None, Some("de-DE,it;q=0.9")), "en");
        assert_eq!(template_locale(Some("es"), Some("nl")), "es");
        assert_eq!(template_locale(Some("en"), Some("nl")), "en");
    }
}
