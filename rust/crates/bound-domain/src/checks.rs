//! The checks that run before a campaign is scheduled (ADR BOUND-003):
//! `GET /api/bound/campaigns/:id/checks` shows them, and scheduling refuses
//! with 422 `CHECKS_FAILED` while one fails. A passing check has an empty
//! message; a failing one says what to fix. The message is built from an id
//! and arguments ([`Msg`]) and written in English; [`CheckReport::localized`]
//! writes it in the request's language.

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter};
use serde::Serialize;
use time::OffsetDateTime;
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::enums::MailDomainDnsStatus;
use weldsuite_schema::tenant::{
    bound_campaigns as campaigns, bound_settings as settings, bound_topics as topics, mail_domains,
};

use crate::audience::{self, Audience};
use crate::config::BoundConfig;
use crate::document::{self, Document};
use crate::email::{is_plausible_email, normalize_email};
use crate::merge::{self, MergeContext};
use crate::personalize::{Personalizer, RecipientLinks};
use crate::policy::{self, Tier};
use crate::quota;
use crate::render::{Brand, Footer, RenderInput, Rendered, render};
use crate::text::Msg;

pub use crate::text::Locale;

/// Gmail clips a message above 102 KB.
pub const MAX_HTML_BYTES: usize = 102 * 1024;

/// Image hosts that stand in for a real picture.
const PLACEHOLDER_HOSTS: &[&str] = &[
    "placehold.co",
    "placehold.it",
    "placeholder.com",
    "via.placeholder.com",
    "placekitten.com",
    "dummyimage.com",
    "picsum.photos",
];

/// The key of `mail_domains.metadata` that marks a domain registered for the
/// `marketing` pool (`POST /api/bound/domains/:id/enable`).
pub const MARKETING_METADATA_KEY: &str = "boundMarketing";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Check {
    pub key: &'static str,
    pub ok: bool,
    /// What to fix, in English (empty when the check passes).
    pub message: String,
    /// The message the English text was written from.
    #[serde(skip)]
    pub msg: Option<Msg>,
}

impl Check {
    /// The check with its message in `locale`.
    #[must_use]
    pub fn localized(&self, locale: Locale) -> Self {
        let message = self
            .msg
            .as_ref()
            .map_or_else(|| self.message.clone(), |msg| msg.render(locale));
        Self {
            message,
            ..self.clone()
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CheckReport {
    pub ok: bool,
    pub checks: Vec<Check>,
}

impl CheckReport {
    pub(crate) fn new(checks: Vec<Check>) -> Self {
        Self {
            ok: checks.iter().all(|check| check.ok),
            checks,
        }
    }

    /// The report with every message in `locale` (the JSON shape does not
    /// change). A message without an id (one built by hand) stays as it is.
    #[must_use]
    pub fn localized(&self, locale: Locale) -> Self {
        Self {
            ok: self.ok,
            checks: self.checks.iter().map(|c| c.localized(locale)).collect(),
        }
    }

    /// The failing checks.
    pub fn failed(&self) -> impl Iterator<Item = &Check> {
        self.checks.iter().filter(|check| !check.ok)
    }
}

/// The report, with what rendering the message produced (the snapshot
/// scheduling stores) and the audience's size.
#[derive(Debug, Clone)]
pub struct Evaluation {
    pub report: CheckReport,
    pub rendered: Option<Rendered>,
    pub audience: u64,
}

/// What the checks read besides the campaign.
pub struct CheckContext<'a> {
    pub tenant: &'a PgPool,
    pub master: &'a PgPool,
    pub workspace_id: &'a str,
    pub workspace_name: &'a str,
    pub config: &'a BoundConfig,
    /// The `weldbound-sending` flag.
    pub sending_enabled: bool,
    pub now: OffsetDateTime,
}

fn pass(key: &'static str) -> Check {
    Check {
        key,
        ok: true,
        message: String::new(),
        msg: None,
    }
}

fn fail(key: &'static str, msg: Msg) -> Check {
    Check {
        key,
        ok: false,
        message: msg.english(),
        msg: Some(msg),
    }
}

fn verdict(key: &'static str, problem: Option<Msg>) -> Check {
    problem.map_or_else(|| pass(key), |msg| fail(key, msg))
}

/// The address's domain, lower case.
#[must_use]
pub fn domain_of(email: &str) -> Option<String> {
    let email = normalize_email(email);
    let (_, domain) = email.rsplit_once('@')?;
    (!domain.is_empty()).then(|| domain.to_owned())
}

/// Whether a sender domain row may send marketing mail: verified, DKIM
/// verified, and registered for the `marketing` pool.
#[must_use]
pub fn marketing_ready(row: &mail_domains::Model) -> bool {
    row.dns_status == Some(MailDomainDnsStatus::Verified)
        && row.dkim_verified == Some(true)
        && row
            .metadata
            .as_ref()
            .is_some_and(|metadata| metadata.get(MARKETING_METADATA_KEY).is_some())
}

/// The sender the campaign goes out as: its own fields, else the settings'.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Sender {
    pub name: Option<String>,
    pub email: String,
    pub reply_to: Option<String>,
}

fn non_empty(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
}

/// The sender of `campaign`, `None` without an address.
#[must_use]
pub fn sender_of(
    campaign: &campaigns::Model,
    settings: Option<&settings::Model>,
) -> Option<Sender> {
    let email = non_empty(campaign.from_email.as_deref())
        .or_else(|| settings.and_then(|s| non_empty(s.from_email.as_deref())))?;
    Some(Sender {
        name: non_empty(campaign.from_name.as_deref())
            .or_else(|| settings.and_then(|s| non_empty(s.from_name.as_deref()))),
        email,
        reply_to: non_empty(campaign.reply_to.as_deref())
            .or_else(|| settings.and_then(|s| non_empty(s.reply_to.as_deref()))),
    })
}

/// The footer, brand and locale from the workspace's settings.
#[must_use]
pub fn render_input<'a>(
    document: &'a Document,
    campaign: &campaigns::Model,
    settings: Option<&settings::Model>,
) -> RenderInput<'a> {
    let mut input = RenderInput::new(document);
    input.subject.clone_from(&campaign.subject);
    input.preheader.clone_from(&campaign.preheader);
    input.web_view_link = true;
    if let Some(settings) = settings {
        input.footer = Footer {
            postal_address: settings.postal_address.clone().unwrap_or_default(),
            footer_text: non_empty(settings.footer_text.as_deref()),
            ..Footer::default()
        };
        input.brand = Brand {
            logo_url: settings.brand_logo_url.clone(),
            color: settings.brand_color.clone(),
        };
        if let Some(locale) = non_empty(settings.locale.as_deref()) {
            input.locale = locale;
        }
    }
    input
}

/// Whether the HTML or the document names a stand-in image host.
#[must_use]
pub fn has_placeholder_image(text: &str) -> bool {
    let text = text.to_ascii_lowercase();
    PLACEHOLDER_HOSTS.iter().any(|host| text.contains(host))
}

/// The merge-tag problems of a message: the subject, the preheader, the
/// rendered body's tags ([`merge::body_problems`]: no statements, only the
/// allowed variables and filters), and the body rendered with sample values
/// (an undefined variable fails). The template engine's own wording inside a
/// problem (`kind`, `detail`) stays English.
#[must_use]
pub fn merge_problems(
    subject: &str,
    preheader: Option<&str>,
    rendered: &Rendered,
    workspace_name: &str,
) -> Vec<Msg> {
    let mut problems = Vec::new();
    problems.extend(
        merge::template_problems(subject)
            .into_iter()
            .map(|problem| Msg::new("checks.mergeSubject").nested("problem", problem)),
    );
    if let Some(preheader) = preheader {
        problems.extend(
            merge::template_problems(preheader)
                .into_iter()
                .map(|problem| Msg::new("checks.mergePreheader").nested("problem", problem)),
        );
    }
    let mut body = merge::body_problems(&rendered.html);
    body.extend(merge::body_problems(&rendered.text));
    body.dedup();
    if !body.is_empty() {
        problems.extend(
            body.into_iter()
                .map(|problem| Msg::new("checks.mergeBody").nested("problem", problem)),
        );
        return problems;
    }
    let render_problem = |detail: &str| Msg::new("checks.mergeRender").arg("detail", &detail);
    match Personalizer::new(rendered) {
        Ok(personalizer) => {
            let context = MergeContext::sample(workspace_name, subject);
            if let Err(error) =
                personalizer.render(&context, &RecipientLinks::sample(rendered.links.len()))
            {
                problems.push(render_problem(&error.0));
            }
        }
        Err(error) => problems.push(render_problem(&error.0)),
    }
    problems
}

struct Content {
    check: Check,
    merge: Check,
    size: Check,
    rendered: Option<Rendered>,
}

fn content_checks(
    campaign: &campaigns::Model,
    settings: Option<&settings::Model>,
    workspace_name: &str,
) -> Content {
    let missing = |message: Msg| Content {
        check: fail("content", message),
        merge: fail("mergeTags", Msg::new("checks.mergeNoContent")),
        size: fail("size", Msg::new("checks.sizeNoContent")),
        rendered: None,
    };
    let Some(value) = campaign.document.as_ref() else {
        return missing(Msg::new("checks.contentMissing"));
    };
    let Ok(mut doc) = serde_json::from_value::<Document>(value.clone()) else {
        return missing(Msg::new("checks.contentNotDocument"));
    };
    doc.sanitize();
    if let Err(issues) = document::validate(&doc) {
        let first = issues
            .iter()
            .take(3)
            .map(ToString::to_string)
            .collect::<Vec<_>>()
            .join("; ");
        // The document validator's own wording stays English.
        return missing(Msg::new("checks.contentInvalid").arg("detail", &first));
    }
    if doc.blocks.is_empty() {
        return missing(Msg::new("checks.contentMissing"));
    }
    let input = render_input(&doc, campaign, settings);
    let rendered = match render(&input) {
        Ok(rendered) => rendered,
        // The renderer's own wording stays English.
        Err(error) => {
            return missing(Msg::new("checks.contentRender").arg("detail", &error));
        }
    };
    let content = if has_placeholder_image(&rendered.html) {
        fail("content", Msg::new("checks.contentPlaceholder"))
    } else {
        pass("content")
    };
    let problems = merge_problems(
        &campaign.subject,
        campaign.preheader.as_deref(),
        &rendered,
        workspace_name,
    );
    let merge_check = verdict("mergeTags", problems.into_iter().next());
    let size = if rendered.html.len() < MAX_HTML_BYTES {
        pass("size")
    } else {
        fail(
            "size",
            Msg::new("checks.sizeTooBig").arg("size", &(rendered.html.len() / 1024)),
        )
    };
    Content {
        check: content,
        merge: merge_check,
        size,
        rendered: Some(rendered),
    }
}

/// The checks on the sender (`sender`, `domain`, `dmarc`): a plausible
/// address whose domain is in this tenant's `mail_domains`, verified, signed
/// and enabled for campaigns, with DMARC. Scheduling runs them with the rest;
/// resuming runs them again, and the worker checks the first two before it
/// sends, so a sender changed after scheduling is never trusted unchecked.
///
/// # Errors
/// A failed statement.
pub async fn sender_checks(tenant: &PgPool, sender: Option<&Sender>) -> Result<Vec<Check>, DbErr> {
    let mut checks = Vec::with_capacity(3);
    checks.push(match sender {
        None => fail("sender", Msg::new("checks.senderMissing")),
        Some(sender) if !is_plausible_email(&sender.email) => {
            fail("sender", Msg::new("checks.senderInvalid"))
        }
        Some(_) => pass("sender"),
    });
    let domain_row = match sender.and_then(|s| domain_of(&s.email)) {
        None => None,
        Some(domain) => {
            mail_domains::Entity::find()
                .filter(mail_domains::Column::DomainName.eq(domain))
                .filter(mail_domains::Column::DeletedAt.is_null())
                .one(&orm(tenant))
                .await?
        }
    };
    checks.push(match &domain_row {
        None => fail("domain", Msg::new("checks.domainMissing")),
        Some(row) if row.dns_status != Some(MailDomainDnsStatus::Verified) => {
            fail("domain", Msg::new("checks.domainUnverified"))
        }
        Some(row) if row.dkim_verified != Some(true) => {
            fail("domain", Msg::new("checks.domainNoDkim"))
        }
        Some(row) if !marketing_ready(row) => fail("domain", Msg::new("checks.domainNotEnabled")),
        Some(_) => pass("domain"),
    });
    checks.push(match &domain_row {
        Some(row) if row.dmarc_verified == Some(true) => pass("dmarc"),
        _ => fail("dmarc", Msg::new("checks.dmarcMissing")),
    });
    Ok(checks)
}

/// Runs every check on the campaign.
///
/// # Errors
/// A database failed (a failing check is not an error).
#[allow(
    clippy::too_many_lines,
    reason = "the checks run in one pass, each pushing its own result"
)]
pub async fn run(ctx: &CheckContext<'_>, campaign: &campaigns::Model) -> Result<Evaluation, DbErr> {
    let tenant = orm(ctx.tenant);
    let settings_row = settings::Entity::find().one(&tenant).await?;
    let settings = settings_row.as_ref();
    let mut checks = Vec::with_capacity(14);

    // topic
    let topic = match campaign.topic_id.as_deref() {
        None => None,
        Some(id) => {
            topics::Entity::find_by_id(id.to_owned())
                .one(&tenant)
                .await?
        }
    };
    checks.push(match (&campaign.topic_id, &topic) {
        (None, _) => fail("topic", Msg::new("checks.topicMissing")),
        (Some(_), None) => fail("topic", Msg::new("checks.topicGone")),
        (Some(_), Some(topic)) if topic.archived_at.is_some() => {
            fail("topic", Msg::new("checks.topicArchived"))
        }
        _ => pass("topic"),
    });

    // audience
    let mut audience_size = 0;
    let mut audience_size_known = false;
    match campaign.topic_id.as_deref() {
        None => checks.push(fail("audience", Msg::new("checks.audienceNoTopic"))),
        Some(topic_id) => {
            let audience = Audience::from_campaign(topic_id, &campaign.audience);
            match audience::count(ctx.tenant, &audience).await {
                Ok(0) => checks.push(fail("audience", Msg::new("checks.audienceEmpty"))),
                Ok(count) => {
                    audience_size = count;
                    audience_size_known = true;
                    checks.push(pass("audience"));
                }
                Err(DbErr::Custom(message)) => checks.push(fail("audience", Msg::text(message))),
                Err(error) => return Err(error),
            }
        }
    }

    // subject
    checks.push(if campaign.subject.trim().is_empty() {
        fail("subject", Msg::new("checks.subjectMissing"))
    } else {
        pass("subject")
    });

    // sender, domain and dmarc
    let sender = sender_of(campaign, settings);
    checks.extend(sender_checks(ctx.tenant, sender.as_ref()).await?);

    // address
    checks.push(
        if non_empty(settings.and_then(|s| s.postal_address.as_deref())).is_some() {
            pass("address")
        } else {
            fail("address", Msg::new("checks.addressMissing"))
        },
    );

    // content, merge tags, size
    let content = content_checks(campaign, settings, ctx.workspace_name);
    checks.push(content.check);
    checks.push(content.merge);
    checks.push(content.size);

    // pool
    checks.push(if ctx.config.transport.is_none() {
        fail("pool", Msg::new("checks.poolNotSetUp"))
    } else if !ctx.sending_enabled {
        fail("pool", Msg::new("checks.poolOff"))
    } else {
        pass("pool")
    });

    // linkDomain
    checks.push(
        if ctx.config.link_domain.is_some() && ctx.config.link_key.is_some() {
            pass("linkDomain")
        } else {
            fail("linkDomain", Msg::new("checks.linkDomainMissing"))
        },
    );

    // policy
    let policy_row = policy::load(ctx.master, ctx.workspace_id).await?;
    let tier = Tier::of_row(&policy_row.tier);
    checks.push(if tier == Tier::Suspended {
        fail("policy", Msg::new("checks.policySuspended"))
    } else if policy_row.paused_at.is_some() {
        fail("policy", Msg::new("checks.policyPaused"))
    } else if tier == Tier::Restricted
        && audience_size_known
        && i64::try_from(audience_size).unwrap_or(i64::MAX) > policy::RESTRICTED_DAILY_LIMIT
    {
        fail(
            "policy",
            Msg::new("checks.policyRestricted").arg("limit", &policy::RESTRICTED_DAILY_LIMIT),
        )
    } else {
        pass("policy")
    });

    // quota
    let quota = quota::quota(ctx.master, ctx.workspace_id, ctx.now).await?;
    checks.push(match quota.left {
        Some(left)
            if quota.spends
                && (left == 0
                    || audience_size_known
                        && i64::try_from(audience_size).unwrap_or(i64::MAX) > left) =>
        {
            fail("quota", Msg::new("checks.creditsLow").arg("left", &left))
        }
        Some(left)
            if audience_size_known && i64::try_from(audience_size).unwrap_or(i64::MAX) > left =>
        {
            fail("quota", Msg::new("checks.quotaLow").arg("left", &left))
        }
        Some(0) => fail("quota", Msg::new("checks.quotaUsedUp")),
        _ => pass("quota"),
    });

    Ok(Evaluation {
        report: CheckReport::new(checks),
        rendered: content.rendered,
        audience: audience_size,
    })
}

#[cfg(test)]
pub(crate) mod tests_support {
    use serde_json::json;
    use time::OffsetDateTime;
    use weldsuite_schema::tenant::bound_campaigns as campaigns;

    pub(crate) fn campaign() -> campaigns::Model {
        let now = OffsetDateTime::UNIX_EPOCH;
        campaigns::Model {
            id: "bcmp_1".to_owned(),
            name: "Test".to_owned(),
            status: "draft".to_owned(),
            topic_id: Some("btop_1".to_owned()),
            audience: json!({}),
            subject: "Hi".to_owned(),
            preheader: None,
            from_name: None,
            from_email: None,
            reply_to: None,
            template_id: None,
            document: None,
            html: None,
            text_content: None,
            track_opens: true,
            track_clicks: true,
            utm: None,
            scheduled_at: None,
            started_at: None,
            finished_at: None,
            paused_at: None,
            pause_reason: None,
            resume_count: 0,
            recipients_total: 0,
            submitted_count: 0,
            delivered_count: 0,
            bounced_count: 0,
            soft_bounced_count: 0,
            failed_count: 0,
            skipped_count: 0,
            opened_count: 0,
            open_total: 0,
            clicked_count: 0,
            click_total: 0,
            machine_click_total: 0,
            unsubscribed_count: 0,
            complained_count: 0,
            created_by: None,
            updated_by: None,
            created_at: now,
            updated_at: now,
            deleted_at: None,
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "tests")]
mod tests {
    use super::tests_support::campaign;
    use serde_json::json;

    use super::*;
    use crate::document::{Align, Block, BlockKind, TextProps};

    fn doc(html: &str) -> Document {
        Document {
            blocks: vec![Block::new(
                "b1",
                BlockKind::Text(TextProps {
                    html: html.to_owned(),
                    align: Align::Left,
                }),
            )],
            ..Document::default()
        }
    }

    fn rendered(html: &str) -> Rendered {
        render(&RenderInput::new(&doc(html))).unwrap()
    }

    #[test]
    fn the_domain_is_the_part_after_the_at() {
        assert_eq!(domain_of(" News@Acme.EU "), Some("acme.eu".to_owned()));
        assert_eq!(domain_of("nobody"), None);
    }

    #[test]
    fn placeholder_images_are_found() {
        assert!(has_placeholder_image(
            "<img src=\"https://placehold.co/600x200\">"
        ));
        assert!(!has_placeholder_image(
            "<img src=\"https://acme.eu/logo.png\">"
        ));
    }

    #[test]
    fn known_merge_tags_pass_and_unknown_ones_fail() {
        let good = rendered("<p>Hi {{ contact.first_name | default(\"there\") }}</p>");
        assert_eq!(
            merge_problems("Hello {{ contact.first_name }}", None, &good, "Acme"),
            Vec::<Msg>::new()
        );
        let bad = rendered("<p>Hi {{ contact.nickname }}</p>");
        assert_ne!(
            merge_problems("Hello", None, &bad, "Acme"),
            Vec::<Msg>::new()
        );
        assert_ne!(
            merge_problems("Hello {{ nope", None, &good, "Acme"),
            Vec::<Msg>::new()
        );
        let looping = rendered("<p>{% for a in range(9) %}x{% endfor %}</p>");
        let problems = merge_problems("Hello", None, &looping, "Acme");
        assert_eq!(problems.len(), 1, "{problems:?}");
        assert!(
            problems[0]
                .render(Locale::EN)
                .starts_with("Content: Only {{ merge tags }}"),
            "{problems:?}"
        );
        let unsafe_filter = rendered("<p>{{ contact.first_name | safe }}</p>");
        assert_ne!(
            merge_problems("Hello", None, &unsafe_filter, "Acme"),
            Vec::<Msg>::new()
        );
    }

    #[test]
    fn a_report_is_ok_only_when_every_check_is() {
        let report = CheckReport::new(vec![
            pass("topic"),
            fail("subject", Msg::new("checks.subjectMissing")),
        ]);
        assert!(!report.ok);
        assert_eq!(report.failed().count(), 1);
        let json = serde_json::to_value(&report).unwrap();
        assert_eq!(
            json["checks"][1],
            json!({ "key": "subject", "ok": false, "message": "Write a subject line" })
        );
    }

    fn locale(tag: &str) -> Locale {
        Locale::parse(tag).unwrap()
    }

    #[test]
    fn a_report_is_written_in_the_requests_language() {
        let report = CheckReport::new(vec![
            pass("topic"),
            fail("subject", Msg::new("checks.subjectMissing")),
            fail("quota", Msg::new("checks.quotaLow").arg("left", &12)),
        ]);
        let nl = report.localized(locale("nl"));
        assert!(!nl.ok);
        assert_eq!(nl.checks[0].message, "");
        assert_eq!(nl.checks[1].message, "Schrijf een onderwerpregel");
        assert!(nl.checks[2].message.contains("12"));
        assert_ne!(nl.checks[2].message, report.checks[2].message);
        for tag in ["es", "fr"] {
            let local = report.localized(locale(tag));
            assert_ne!(local.checks[1].message, report.checks[1].message, "{tag}");
        }
        // English is the construction text; the JSON keeps its shape.
        assert_eq!(report.localized(Locale::EN), report);
        let json = serde_json::to_value(&nl).unwrap();
        assert_eq!(
            json["checks"][1],
            json!({ "key": "subject", "ok": false, "message": "Schrijf een onderwerpregel" })
        );
    }

    #[test]
    fn a_merge_problem_names_where_it_is_in_every_language() {
        let good = rendered("<p>Hi</p>");
        let problems = merge_problems("Hello {{ contact.nickname }}", None, &good, "Acme");
        assert_eq!(problems.len(), 1);
        let en = problems[0].render(Locale::EN);
        assert!(en.starts_with("Subject: "), "{en}");
        assert!(en.contains("{{ contact.nickname }}"), "{en}");
        let nl = problems[0].render(locale("nl"));
        assert!(nl.starts_with("Onderwerpregel: "), "{nl}");
        assert!(nl.contains("{{ contact.nickname }}"), "{nl}");
        let es = problems[0].render(locale("es"));
        assert!(es.starts_with("Asunto: "), "{es}");
        assert!(es.contains("{{ contact.nickname }}"), "{es}");
    }

    #[test]
    fn the_sender_falls_back_to_the_settings() {
        let now = OffsetDateTime::UNIX_EPOCH;
        let settings = settings::Model {
            id: "bset_1".to_owned(),
            from_name: Some("Acme".to_owned()),
            from_email: Some("news@acme.eu".to_owned()),
            reply_to: None,
            postal_address: None,
            footer_text: None,
            double_opt_in: true,
            track_opens: true,
            track_clicks: true,
            brand_logo_url: None,
            brand_color: None,
            locale: None,
            created_at: now,
            updated_at: now,
        };
        let mut campaign = campaign();
        let sender = sender_of(&campaign, Some(&settings)).unwrap();
        assert_eq!(sender.email, "news@acme.eu");
        campaign.from_email = Some("other@acme.eu".to_owned());
        assert_eq!(
            sender_of(&campaign, Some(&settings)).unwrap().email,
            "other@acme.eu"
        );
        campaign.from_email = None;
        assert!(sender_of(&campaign, None).is_none());
    }

    #[test]
    fn content_without_a_document_fails_three_checks() {
        let content = content_checks(&campaign(), None, "Acme");
        assert!(!content.check.ok && !content.merge.ok && !content.size.ok);
    }

    #[test]
    fn a_small_valid_document_passes_the_content_checks() {
        let mut campaign = campaign();
        campaign.document =
            Some(serde_json::to_value(doc("<p>Hello {{ contact.first_name }}</p>")).unwrap());
        let content = content_checks(&campaign, None, "Acme");
        assert!(content.check.ok, "{}", content.check.message);
        assert!(content.merge.ok, "{}", content.merge.message);
        assert!(content.size.ok);
        assert!(content.rendered.is_some());
    }
}
