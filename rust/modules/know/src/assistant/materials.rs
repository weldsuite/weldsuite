//! What the assistant reads to find something new: notes of meetings the
//! person was in, projects of theirs that finished, tickets that were solved
//! and, only when they ask for it on the first day, mail they sent
//! themselves. Each needs the app's own read permission and shows nothing
//! the person could not open there.

use std::collections::HashMap;
use std::fmt::Write as _;

use sea_orm::sea_query::{Expr, ExprTrait as _};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Value, json};
use time::{OffsetDateTime, PrimitiveDateTime};
use weldsuite_catalogs::permission_keys::{
    MEETINGS_READ, MESSAGES_READ, PROJECTS_READ, TICKETS_READ,
};
use weldsuite_db::{orm, utc_timestamp};
use weldsuite_events::iso_timestamp;
use weldsuite_flow_domain::access::member_project_ids;
use weldsuite_schema::tenant::{
    desk_conversations, desk_messages, mail_accounts, mail_messages, meeting_sessions, meetings,
    project_lessons, projects, tasks,
};

use super::questions::Source;
use super::{Ctx, short};
use crate::Refusal;

/// The most of one kind, and of one text.
const PER_KIND: u64 = 6;
const TEXT_CHARS: usize = 6000;
const MAILS: u64 = 30;
const MAIL_CHARS: usize = 900;

/// Something that was read.
pub(super) struct Material {
    /// The record it is, so it is not proposed twice.
    pub(super) key: String,
    pub(super) source: Source,
    pub(super) text: String,
    /// Only for who it was read for: it may not be passed on by itself.
    pub(super) private: bool,
}

fn source(app: &str, title: &str, at: Option<PrimitiveDateTime>, url: Option<String>) -> Source {
    Source {
        app: app.to_owned(),
        title: short(title, 200),
        at: at.map(|at| iso_timestamp(at.assume_utc())),
        url,
        quote: None,
    }
}

/// Notes of meetings the caller was in that ended since.
pub(super) async fn meeting_notes(
    ctx: &Ctx,
    since: OffsetDateTime,
) -> Result<Vec<Material>, Refusal> {
    use meeting_sessions::Column as C;
    if !ctx.caller.can(MEETINGS_READ) {
        return Ok(Vec::new());
    }
    let db = orm(ctx.db());
    let sessions = meeting_sessions::Entity::find()
        .filter(C::EndedAt.gte(utc_timestamp(since)))
        .filter(C::SummaryText.is_not_null())
        .filter(Expr::cust_with_values(
            "participants @> $1::jsonb",
            [json!([{ "userId": ctx.user() }])],
        ))
        .order_by_desc(C::EndedAt)
        .limit(PER_KIND)
        .all(&db)
        .await?;
    let titles: HashMap<String, String> = meetings::Entity::find()
        .select_only()
        .columns([meetings::Column::Id, meetings::Column::Title])
        .filter(
            meetings::Column::Id.is_in(sessions.iter().map(|session| session.meeting_id.clone())),
        )
        .filter(meetings::Column::DeletedAt.is_null())
        .into_tuple::<(String, String)>()
        .all(&db)
        .await?
        .into_iter()
        .collect();
    Ok(sessions
        .into_iter()
        .filter_map(|session| {
            let title = titles.get(&session.meeting_id)?;
            Some(Material {
                key: session.id,
                source: source(
                    "weldmeet",
                    title,
                    session.ended_at,
                    Some(format!("/weldmeet/{}", session.meeting_id)),
                ),
                text: short(&session.summary_text?, TEXT_CHARS),
                private: true,
            })
        })
        .collect())
}

/// The caller's projects that finished since, with their tasks and lessons.
pub(super) async fn finished_projects(
    ctx: &Ctx,
    since: OffsetDateTime,
) -> Result<Vec<Material>, Refusal> {
    use projects::Column as C;
    if !ctx.caller.can(PROJECTS_READ) {
        return Ok(Vec::new());
    }
    let mine = member_project_ids(ctx.db(), ctx.user()).await?;
    if mine.is_empty() {
        return Ok(Vec::new());
    }
    let db = orm(ctx.db());
    let found = projects::Entity::find()
        .filter(C::Id.is_in(mine))
        .filter(C::Status.is_in(["Completed", "Closed"]))
        .filter(C::UpdatedAt.gte(utc_timestamp(since)))
        .filter(C::DeletedAt.is_null())
        .order_by_desc(C::UpdatedAt)
        .limit(PER_KIND)
        .all(&db)
        .await?;
    let mut out = Vec::new();
    for project in found {
        let done: Vec<String> = tasks::Entity::find()
            .select_only()
            .column(tasks::Column::Title)
            .filter(tasks::Column::ProjectId.eq(&project.id))
            .filter(tasks::Column::DeletedAt.is_null())
            .order_by_asc(tasks::Column::CreatedAt)
            .order_by_asc(tasks::Column::Id)
            .limit(60)
            .into_tuple()
            .all(&db)
            .await?;
        let lessons: Vec<(String, String)> = project_lessons::Entity::find()
            .select_only()
            .columns([
                project_lessons::Column::Category,
                project_lessons::Column::Text,
            ])
            .filter(project_lessons::Column::ProjectId.eq(&project.id))
            .filter(project_lessons::Column::DeletedAt.is_null())
            .limit(40)
            .into_tuple()
            .all(&db)
            .await?;
        let mut text = project.description.clone().unwrap_or_default();
        let dates = |start: Option<PrimitiveDateTime>, end: Option<PrimitiveDateTime>| {
            start
                .zip(end)
                .map(|(start, end)| format!("{} to {}", start.date(), end.date()))
        };
        if let Some(planned) = dates(project.start_date, project.end_date) {
            let _ = write!(text, "\nPlanned: {planned}");
        }
        if let Some(took) = dates(project.actual_start_date, project.actual_end_date) {
            let _ = write!(text, "\nTook: {took}");
        }
        if !done.is_empty() {
            text.push_str("\nTasks, in order:\n");
            text.push_str(&done.join("\n"));
        }
        for (category, lesson) in lessons {
            let _ = write!(text, "\nLesson ({category}): {lesson}");
        }
        // A project with only a name says nothing about how work is done.
        if text.trim().chars().count() < 80 {
            continue;
        }
        out.push(Material {
            source: source(
                "weldflow",
                &project.name,
                project.actual_end_date.or(Some(project.updated_at)),
                Some(format!("/weldflow/project/{}", project.id)),
            ),
            key: project.id,
            text: short(&text, TEXT_CHARS),
            private: false,
        });
    }
    Ok(out)
}

/// Solved tickets with what the customer asked and the team answered.
pub(super) async fn solved_tickets(
    ctx: &Ctx,
    since: OffsetDateTime,
) -> Result<Vec<Material>, Refusal> {
    use desk_conversations::Column as C;
    if !ctx.caller.can(TICKETS_READ) {
        return Ok(Vec::new());
    }
    let db = orm(ctx.db());
    let found = desk_conversations::Entity::find()
        .filter(C::State.eq("closed"))
        .filter(C::ResolvedAt.gte(utc_timestamp(since)))
        .filter(C::MergedIntoId.is_null())
        .order_by_desc(C::ResolvedAt)
        .limit(PER_KIND)
        .all(&db)
        .await?;
    let mut out = Vec::new();
    for ticket in found {
        let said: Vec<(String, Option<String>)> = desk_messages::Entity::find()
            .select_only()
            .columns([
                desk_messages::Column::AuthorType,
                desk_messages::Column::Body,
            ])
            .filter(desk_messages::Column::ConversationId.eq(&ticket.id))
            .filter(desk_messages::Column::Kind.eq("message"))
            .order_by_asc(desk_messages::Column::CreatedAt)
            .limit(20)
            .into_tuple()
            .all(&db)
            .await?;
        // Without an answer of the team there is nothing to learn.
        if !said.iter().any(|(author, _)| author == "agent") {
            continue;
        }
        let text = said
            .iter()
            .filter_map(|(author, body)| {
                let who = if author == "agent" {
                    "Team"
                } else {
                    "Customer"
                };
                Some(format!("{who}: {}", plain(body.as_deref()?)))
            })
            .collect::<Vec<_>>()
            .join("\n");
        out.push(Material {
            source: source(
                "welddesk",
                ticket.title.as_deref().unwrap_or("Ticket"),
                ticket.resolved_at,
                Some(format!("/welddesk/inbox/{}", ticket.id)),
            ),
            key: ticket.id,
            text: short(&text, TEXT_CHARS / 2),
            private: false,
        });
    }
    Ok(out)
}

/// Mail the caller wrote from a mailbox of their own, the quoted messages
/// left out.
pub(super) async fn sent_mail(ctx: &Ctx, since: OffsetDateTime) -> Result<Vec<Material>, Refusal> {
    use mail_messages::Column as C;
    if !ctx.caller.can(MESSAGES_READ) {
        return Ok(Vec::new());
    }
    let db = orm(ctx.db());
    let own: Vec<(String, String)> = mail_accounts::Entity::find()
        .select_only()
        .columns([mail_accounts::Column::Id, mail_accounts::Column::Email])
        .filter(mail_accounts::Column::DeletedAt.is_null())
        .filter(Expr::col(mail_accounts::Column::IsShared).is_not(true))
        .filter(Expr::cust_with_values(
            "assigned_user_ids = $1::jsonb",
            [json!([ctx.user()])],
        ))
        .into_tuple()
        .all(&db)
        .await?;
    let mut out = Vec::new();
    for (account, address) in own {
        let found = mail_messages::Entity::find()
            .filter(C::AccountId.eq(&account))
            .filter(C::SentDate.gte(utc_timestamp(since)))
            .filter(Expr::col(C::IsDraft).is_not(true))
            .filter(Expr::col(C::IsTrash).is_not(true))
            .filter(Expr::cust_with_values(
                "lower(\"from\"->>'email') = $1",
                [address.to_lowercase()],
            ))
            .order_by_desc(C::SentDate)
            .limit(MAILS)
            .all(&db)
            .await?;
        out.extend(found.into_iter().filter_map(|mail| {
            let text = own_words(mail.text_body.as_deref()?);
            (text.chars().count() > 80).then(|| Material {
                source: source(
                    "weldmail",
                    mail.subject.as_deref().unwrap_or_default(),
                    Some(mail.sent_date),
                    None,
                ),
                key: mail.id,
                text: short(&text, MAIL_CHARS),
                private: true,
            })
        }));
    }
    Ok(out)
}

/// A message without what it quotes.
fn own_words(text: &str) -> String {
    text.lines()
        .map(str::trim)
        .take_while(|line| {
            let quotes = line.starts_with('>') || line.starts_with("-----");
            let introduces = line.ends_with(':')
                && line.contains('@')
                && line.chars().any(|c| c.is_ascii_digit());
            !quotes && !introduces
        })
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_owned()
}

/// Text without tags.
fn plain(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut inside = false;
    for c in html.chars() {
        match c {
            '<' => inside = true,
            '>' if inside => {
                inside = false;
                out.push(' ');
            }
            _ if !inside => out.push(c),
            _ => {}
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// What a model reads: `[1] Title` and the text, within `budget` characters.
pub(super) fn as_text(materials: &[Material], budget: usize) -> String {
    let each = budget / materials.len().max(1);
    materials
        .iter()
        .enumerate()
        .map(|(index, material)| {
            let kind = match material.source.app.as_str() {
                "weldmeet" => "Notes of a meeting",
                "weldflow" => "A finished project",
                "welddesk" => "A solved ticket",
                _ => "Mail they sent",
            };
            format!(
                "[{}] {kind}: {} ({})\n{}",
                index + 1,
                material.source.title,
                material
                    .source
                    .at
                    .as_deref()
                    .map_or("", |at| at.get(..10).unwrap_or(at)),
                short(&material.text, each),
            )
        })
        .collect::<Vec<_>>()
        .join("\n\n")
}

/// `quote` when the material really says it; a model may not make one up.
pub(super) fn quoted(material: &Material, quote: &Value) -> Option<String> {
    let squeeze = |text: &str| {
        text.to_lowercase()
            .chars()
            .filter(|c| c.is_alphanumeric())
            .collect::<String>()
    };
    let quote = short(quote.as_str()?, 400);
    let wanted = squeeze(&quote);
    (wanted.chars().count() > 5 && squeeze(&material.text).contains(&wanted)).then_some(quote)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_quote_has_to_be_there() {
        let material = Material {
            key: "m".to_owned(),
            source: source("weldmeet", "Workshop", None, None),
            text: "Kees: **Smoked oak** needs four days of oil, or it stains.".to_owned(),
            private: true,
        };
        let quote = |text: &str| quoted(&material, &json!(text));
        assert!(quote("“Smoked oak needs four days of oil”").is_some());
        assert!(quote("Smoked oak needs five days of oil").is_none());
        assert!(quote("oak").is_none());
        assert!(quoted(&material, &Value::Null).is_none());
    }

    #[test]
    fn a_reply_is_read_without_what_it_answers() {
        let mail = "We start on Monday.\n\nOn 4 Jan 2027 Mirjam <m@bakker.example> wrote:\n> When?";
        assert_eq!(own_words(mail), "We start on Monday.");
        assert_eq!(own_words("Yes\n> no"), "Yes");
        assert_eq!(plain("<p>One</p><p>two</p>"), "One two");
    }
}
