//! WeldFlow's emails (`packages/core/emails/src/templates/flow/`): a status
//! report was published (`flow.status-report`), a CRM contact is invited to
//! the client project portal (`flow.portal-invitation`) and a member's daily
//! task digest (`flow.digest`). Each function takes the template's props,
//! picks the variant its React component would render and fills it in.
//! [`period_label`] writes a report period the way `periodLabel` does in
//! `format.ts`.

use std::collections::BTreeMap;

use minijinja::Value;

use crate::date::format_medium_date;
use crate::{EmailBrand, EmailError, EmailLocale, RenderedEmail, format_date, render};

/// The overall colour of a published report (`grey`, no data, is never published).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Overall {
    #[default]
    Green,
    Amber,
    Red,
}

impl Overall {
    /// The colour as the status report stores it (`green`, `amber`, `red`).
    pub fn parse(colour: &str) -> Option<Self> {
        match colour {
            "green" => Some(Self::Green),
            "amber" => Some(Self::Amber),
            "red" => Some(Self::Red),
            _ => None,
        }
    }
}

/// `FlowStatusReportEmailProps`.
#[derive(Debug, Clone, Default)]
pub struct FlowStatusReport {
    /// The greeting name; without one the email opens without it.
    pub recipient_name: Option<String>,
    pub project_name: String,
    /// The period as the recipient reads it ([`period_label`]).
    pub period_label: String,
    pub overall: Overall,
    /// The project manager's summary; line breaks are kept.
    pub summary: String,
    pub published_by: Option<String>,
    /// Absolute link to the report (the app for members, the portal for contacts).
    pub url: String,
}

/// Render `flow.status-report` for one recipient.
pub fn status_report(
    locale: EmailLocale,
    brand: &EmailBrand,
    props: &FlowStatusReport,
) -> Result<RenderedEmail, EmailError> {
    let mut flags = Vec::new();
    let mut values = BTreeMap::new();
    values.insert(
        "project_name".to_owned(),
        Value::from(props.project_name.as_str()),
    );
    values.insert(
        "period_label".to_owned(),
        Value::from(props.period_label.as_str()),
    );
    values.insert("summary".to_owned(), Value::from(props.summary.as_str()));
    values.insert("url".to_owned(), Value::from(props.url.as_str()));
    // `props.recipientName?.trim()`
    if let Some(name) = trimmed(props.recipient_name.as_deref()) {
        flags.push("name");
        values.insert("recipient_name".to_owned(), Value::from(name));
    }
    // `props.publishedBy?.trim()`
    if let Some(by) = trimmed(props.published_by.as_deref()) {
        flags.push("by");
        values.insert("published_by".to_owned(), Value::from(by));
    }
    match props.overall {
        Overall::Green => {}
        Overall::Amber => flags.push("amber"),
        Overall::Red => flags.push("red"),
    }
    render("flow.status-report", locale, brand, &flags, values)
}

/// `FlowPortalInvitationEmailProps`.
#[derive(Debug, Clone, Default)]
pub struct FlowPortalInvitation {
    /// The greeting name; without one the email opens without it.
    pub contact_name: Option<String>,
    pub project_name: String,
    /// The workspace member who sent the invitation.
    pub invited_by: Option<String>,
    pub workspace_name: String,
    /// Absolute link to the project in the portal.
    pub url: String,
}

/// Render `flow.portal-invitation` for one contact (callers pass the
/// workspace brand: the recipient is outside the workspace).
pub fn portal_invitation(
    locale: EmailLocale,
    brand: &EmailBrand,
    props: &FlowPortalInvitation,
) -> Result<RenderedEmail, EmailError> {
    let mut flags = Vec::new();
    let mut values = BTreeMap::new();
    values.insert(
        "project_name".to_owned(),
        Value::from(props.project_name.as_str()),
    );
    values.insert(
        "workspace_name".to_owned(),
        Value::from(props.workspace_name.as_str()),
    );
    values.insert("url".to_owned(), Value::from(props.url.as_str()));
    // `props.contactName?.trim()`
    if let Some(name) = trimmed(props.contact_name.as_deref()) {
        flags.push("name");
        values.insert("contact_name".to_owned(), Value::from(name));
    }
    // `props.invitedBy?.trim()`
    if let Some(by) = trimmed(props.invited_by.as_deref()) {
        flags.push("by");
        values.insert("invited_by".to_owned(), Value::from(by));
    }
    render("flow.portal-invitation", locale, brand, &flags, values)
}

/// One task in the daily digest (`DigestTask`).
#[derive(Debug, Clone, Default)]
pub struct DigestTask {
    pub title: String,
    /// The project's name; shown after the title when it is not blank.
    pub project_name: Option<String>,
    /// A personal (standalone) task: without a project name it reads
    /// "Personal".
    pub personal: bool,
    /// ISO date-time the task is due; shown as a medium date ("Oct 5, 2026").
    pub due_date: String,
    /// Absolute link that opens the task (`/weldflow/task/{id}`).
    pub url: String,
}

/// `FlowDigestEmailProps`.
#[derive(Debug, Clone, Default)]
pub struct FlowDigest {
    pub first_name: String,
    pub workspace_name: String,
    pub overdue: Vec<DigestTask>,
    pub due_today: Vec<DigestTask>,
    pub due_this_week: Vec<DigestTask>,
    /// IANA zone of the workspace; dates are shown in it (UTC when invalid).
    pub timezone: Option<String>,
    /// The digest's date (ISO), shown in the kicker as a long date.
    pub date: String,
    /// Absolute link to My Tasks.
    pub tasks_url: String,
    /// Absolute link to the digest's settings (Settings → Notifications).
    pub settings_url: String,
}

/// Render `flow.digest`, the daily task digest, for one member: the sections
/// that have tasks, each task linked with its project and due date. The
/// subject counts the overdue tasks when there are any (variant `overdue`),
/// else every task listed.
pub fn digest(
    locale: EmailLocale,
    brand: &EmailBrand,
    props: &FlowDigest,
) -> Result<RenderedEmail, EmailError> {
    let zone = zone_or(props.timezone.as_deref());
    let mut flags = Vec::new();
    let mut values = BTreeMap::new();
    for (key, value) in [
        ("first_name", &props.first_name),
        ("workspace_name", &props.workspace_name),
        ("tasks_url", &props.tasks_url),
        ("settings_url", &props.settings_url),
    ] {
        values.insert(key.to_owned(), Value::from(value.as_str()));
    }
    values.insert(
        "date".to_owned(),
        Value::from(format_date(&props.date, locale, zone)?),
    );
    let lists = [
        ("overdue", "overdue_count", &props.overdue),
        ("today", "today_count", &props.due_today),
        ("week", "week_count", &props.due_this_week),
    ];
    let mut total = 0;
    for (list, count, tasks) in lists {
        total += tasks.len();
        values.insert(count.to_owned(), Value::from(tasks.len()));
        values.insert(list.to_owned(), digest_rows(tasks, locale, zone)?);
    }
    values.insert("total".to_owned(), Value::from(total));
    if !props.overdue.is_empty() {
        flags.push("overdue");
    }
    render("flow.digest", locale, brand, &flags, values)
}

/// A section's rows: `task.projectName?.trim() || (task.personal ? t.personal
/// : undefined)` picks the shape (`project`, `personal`, `plain`).
fn digest_rows(tasks: &[DigestTask], locale: EmailLocale, zone: &str) -> Result<Value, EmailError> {
    let rows = tasks
        .iter()
        .map(|task| {
            let mut row = BTreeMap::new();
            let shape = match trimmed(task.project_name.as_deref()) {
                Some(project) => {
                    row.insert("project".to_owned(), Value::from(project));
                    "project"
                }
                None if task.personal => "personal",
                None => "plain",
            };
            row.insert("shape".to_owned(), Value::from(shape));
            row.insert("title".to_owned(), Value::from(task.title.as_str()));
            row.insert("url".to_owned(), Value::from(task.url.as_str()));
            row.insert(
                "due".to_owned(),
                Value::from(format_medium_date(&task.due_date, locale, zone)?),
            );
            Ok(Value::from(row))
        })
        .collect::<Result<Vec<_>, EmailError>>()?;
    Ok(Value::from(rows))
}

/// The zone the props name when it is valid, else UTC (`zoneOr`).
fn zone_or(zone: Option<&str>) -> &str {
    match zone {
        Some(zone)
            if !zone.is_empty()
                && zone.encode_utf16().count() <= 50
                && jiff::tz::TimeZone::get(zone).is_ok() =>
        {
            zone
        }
        _ => "UTC",
    }
}

/// `value?.trim()`, with an empty result counting as absent.
fn trimmed(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|v| !v.is_empty())
}

/// Two ASCII digits as a number.
fn two_digits(text: &str) -> Option<u32> {
    let bytes = text.as_bytes();
    match bytes {
        [tens @ b'0'..=b'9', ones @ b'0'..=b'9'] => {
            Some(u32::from(tens - b'0') * 10 + u32::from(ones - b'0'))
        }
        _ => None,
    }
}

/// `periodLabel(locale, period)`: the ISO week `2026-W45` is `Week 45, 2026`,
/// the month `2026-11` is `November 2026` (`november 2026` in Dutch). Any
/// other text, including a week or month out of range, is returned as it is.
pub fn period_label(locale: EmailLocale, period: &str) -> String {
    let Some((year, rest)) = period.split_once('-') else {
        return period.to_owned();
    };
    if year.len() != 4 || !year.bytes().all(|b| b.is_ascii_digit()) {
        return period.to_owned();
    }
    if let Some(week) = rest.strip_prefix('W') {
        return match two_digits(week) {
            Some(number @ 1..=53) => format!("Week {number}, {year}"),
            _ => period.to_owned(),
        };
    }
    match two_digits(rest) {
        Some(month @ 1..=12) => {
            // `dates.months` of the email strings, as `periodLabel` reads them.
            let name = crate::data::strings(locale)["dates"]["months"]
                [usize::try_from(month - 1).unwrap_or_default()]
            .as_str()
            .unwrap_or_default();
            format!("{name} {year}")
        }
        _ => period.to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn report() -> FlowStatusReport {
        FlowStatusReport {
            recipient_name: Some("Noor".into()),
            project_name: "Customer Portal Relaunch".into(),
            period_label: "Week 45, 2026".into(),
            overall: Overall::Amber,
            summary: "Catalogue API done.\nGo-live holds <15 Jan>.".into(),
            published_by: Some("Sanne Jansen".into()),
            url: "https://app.weldsuite.org/w/org_acme/weldflow/project/proj_1/governance".into(),
        }
    }

    #[test]
    fn a_status_report_says_the_colour_the_period_and_the_summary() {
        let brand = EmailBrand::weldsuite("WeldFlow");
        let en = status_report(EmailLocale::EN, &brand, &report()).expect("renders");
        assert_eq!(
            en.subject,
            "Status report: Customer Portal Relaunch, Week 45, 2026 (At risk)"
        );
        assert!(en.text.contains("Overall status: At risk"));
        assert!(
            en.text
                .contains("Hi Noor, here is the latest status report.")
        );
        assert!(en.text.contains("Published by Sanne Jansen."));
        // The summary keeps its lines and is escaped.
        assert!(en.html.contains("Go-live holds &lt;15 Jan&gt;."));
        assert!(en.html.contains("<br"));
        assert!(
            en.html.contains(
                "https://app.weldsuite.org/w/org_acme/weldflow/project/proj_1/governance"
            )
        );

        let nl = status_report(EmailLocale::from_tag("nl"), &brand, &report()).expect("renders");
        assert_eq!(
            nl.subject,
            "Statusrapport: Customer Portal Relaunch, Week 45, 2026 (Loopt risico)"
        );
        assert!(nl.text.contains("Algemene status: Loopt risico"));
        assert!(
            nl.text
                .contains("Goedendag Noor, hierbij het laatste statusrapport.")
        );
    }

    #[test]
    fn each_colour_has_its_own_wording_and_no_name_or_author_drops_the_lines() {
        let brand = EmailBrand::weldsuite("WeldFlow");
        for (overall, en, nl) in [
            (Overall::Green, "(On track)", "(Op schema)"),
            (Overall::Amber, "(At risk)", "(Loopt risico)"),
            (Overall::Red, "(Off track)", "(Achter op schema)"),
        ] {
            let props = FlowStatusReport {
                overall,
                recipient_name: Some("  ".into()),
                published_by: None,
                ..report()
            };
            let english = status_report(EmailLocale::EN, &brand, &props).expect("renders");
            assert!(english.subject.ends_with(en), "{}", english.subject);
            assert!(english.text.contains("Here is the latest status report."));
            assert!(!english.text.contains("Published by"));
            let dutch =
                status_report(EmailLocale::from_tag("nl"), &brand, &props).expect("renders");
            assert!(dutch.subject.ends_with(nl), "{}", dutch.subject);
        }
    }

    #[test]
    fn a_workspace_brand_names_the_workspace_and_the_accent_colours_the_button() {
        let brand = EmailBrand::Workspace {
            name: "Acme Studio".into(),
            logo_url: None,
            accent_color: Some("#2563eb".into()),
        };
        let email = status_report(EmailLocale::EN, &brand, &report()).expect("renders");
        assert!(email.html.contains("#2563eb"));
        assert!(email.text.contains("Acme Studio"));
        assert!(email.text.contains("Sent via WeldSuite"));
    }

    #[test]
    fn a_portal_invitation_names_the_project_the_inviter_and_the_workspace() {
        let brand = EmailBrand::Workspace {
            name: "Acme Studio".into(),
            logo_url: None,
            accent_color: None,
        };
        let props = FlowPortalInvitation {
            contact_name: Some("Femke".into()),
            project_name: "Customer Portal Relaunch".into(),
            invited_by: Some("Sanne Jansen".into()),
            workspace_name: "Acme Studio".into(),
            url: "https://projects.weldsuite.org/ws_acme/projects/proj_1".into(),
        };
        let en = portal_invitation(EmailLocale::EN, &brand, &props).expect("renders");
        assert_eq!(
            en.subject,
            "You have been invited to follow Customer Portal Relaunch"
        );
        assert!(
            en.text
                .contains("Sanne Jansen invited you to follow a project")
        );
        assert!(en.text.contains("Hi Femke,"));
        assert!(en.text.contains("In the project portal of Acme Studio"));
        assert!(
            en.html
                .contains("https://projects.weldsuite.org/ws_acme/projects/proj_1")
        );

        let nl = portal_invitation(EmailLocale::from_tag("nl"), &brand, &props).expect("renders");
        assert_eq!(
            nl.subject,
            "U bent uitgenodigd om Customer Portal Relaunch te volgen"
        );
        assert!(
            nl.text
                .contains("Sanne Jansen heeft u uitgenodigd om een project te volgen")
        );
        assert!(nl.text.contains("Goedendag Femke,"));

        let anonymous = FlowPortalInvitation {
            contact_name: None,
            invited_by: Some(" ".into()),
            ..props
        };
        let plain = portal_invitation(EmailLocale::EN, &brand, &anonymous).expect("renders");
        assert!(
            plain
                .text
                .contains("You have been invited to follow a project")
        );
        assert!(plain.text.contains("Hi,"));
    }

    #[test]
    fn overall_reads_the_stored_colours() {
        assert_eq!(Overall::parse("green"), Some(Overall::Green));
        assert_eq!(Overall::parse("amber"), Some(Overall::Amber));
        assert_eq!(Overall::parse("red"), Some(Overall::Red));
        assert_eq!(Overall::parse("grey"), None);
    }

    #[test]
    fn a_week_is_labelled_the_same_in_both_languages() {
        for locale in [EmailLocale::EN, EmailLocale::from_tag("nl")] {
            assert_eq!(period_label(locale, "2026-W45"), "Week 45, 2026");
            assert_eq!(period_label(locale, "2026-W05"), "Week 5, 2026");
            assert_eq!(period_label(locale, "2026-W53"), "Week 53, 2026");
        }
    }

    #[test]
    fn a_month_is_labelled_in_the_language_of_the_reader() {
        assert_eq!(period_label(EmailLocale::EN, "2026-11"), "November 2026");
        assert_eq!(
            period_label(EmailLocale::from_tag("nl"), "2026-11"),
            "november 2026"
        );
        assert_eq!(period_label(EmailLocale::EN, "2026-01"), "January 2026");
        assert_eq!(
            period_label(EmailLocale::from_tag("nl"), "2026-03"),
            "maart 2026"
        );
        assert_eq!(
            period_label(EmailLocale::from_tag("nl"), "2026-12"),
            "december 2026"
        );
    }

    #[test]
    fn anything_else_is_returned_as_it_is() {
        for other in [
            "2026-W00",
            "2026-W54",
            "2026-13",
            "2026-00",
            "2026",
            "Q4",
            "",
            " 2026-W45",
            "2026-W4",
            "20266-W45",
            "2026-W45 ",
            "2026-W4a",
            "2026-1",
            "2026-W45-1",
        ] {
            assert_eq!(period_label(EmailLocale::EN, other), other);
        }
    }
}
