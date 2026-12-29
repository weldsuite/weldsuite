//! The hosted unsubscribe page, `/public/reach/unsubscribe/{token}`, served
//! on the link domain (`REACH_LINK_DOMAIN`) without a session: the signed
//! token in the email is the credential
//! (`weldsuite_reach_domain::unsubscribe`).
//!
//! `GET` shows a page with one button and changes nothing, so a link scanner
//! that opens the address unsubscribes nobody. `POST` opts the recipient out,
//! from that button and from a mail client's one-click unsubscribe (RFC 8058)
//! alike: the address goes to `reach_suppressions` and the sequence stops, as
//! for a reply that says "stop". A forged or unknown token gets the same 404.

use axum::Router;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use http::header::{
    ACCEPT_LANGUAGE, CACHE_CONTROL, CONTENT_LANGUAGE, CONTENT_SECURITY_POLICY, CONTENT_TYPE,
    REFERRER_POLICY, X_CONTENT_TYPE_OPTIONS,
};
use http::{HeaderMap, HeaderName, HeaderValue, StatusCode};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use sqlx::PgPool;
use weldsuite_db::{Keyring, orm};
use weldsuite_events::{EntityEventPublisher, EventContext, EventSource};
use weldsuite_i18n::{Locale, t, tf};
use weldsuite_reach_domain::unsubscribe::{UNSUBSCRIBE_PATH, verify};
use weldsuite_reach_domain::{ReachError, ReachResult};
use weldsuite_schema::tenant::{reach_messages, reach_settings};

use crate::db_error;
use crate::effects::{Target, apply_unsubscribe, load_target_prospect};
use crate::inbound::deliver::complete_campaign_if_finished;
use crate::send::{SendTenants, SystemEvents};

/// No script, no request to anywhere; the form posts to the page itself.
const CSP: &str = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

const STYLE: &str = "body{margin:0;font:16px/1.5 system-ui,sans-serif;background:#f6f6f7;color:#18181b}main{max-width:26rem;margin:12vh auto 0;padding:2rem;background:#fff;border:1px solid #e4e4e7;border-radius:12px;overflow-wrap:anywhere}h1{margin:0 0 .75rem;font-size:1.25rem}p{margin:0}button{margin-top:1.5rem;padding:.6rem 1.1rem;border:0;border-radius:8px;background:#18181b;color:#fff;font:inherit;cursor:pointer}@media(prefers-color-scheme:dark){body{background:#09090b;color:#fafafa}main{background:#18181b;border-color:#27272a}button{background:#fafafa;color:#18181b}}";

/// What the page needs.
#[derive(Clone)]
pub struct UnsubscribePages {
    /// The keys the links are signed with.
    pub keyring: Keyring,
    pub tenants: SendTenants,
    pub events: EntityEventPublisher,
}

/// The public route. Mount it at the root, ahead of the session layers.
pub fn public_router<S>(pages: UnsubscribePages) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new()
        .route(
            &format!("{UNSUBSCRIBE_PATH}/{{token}}"),
            get(show).post(opt_out),
        )
        .with_state(pages)
}

/// The email a link was sent in.
struct Sent {
    db: PgPool,
    org_id: String,
    message: reach_messages::Model,
}

/// The message a token names; `None` for a token that names nothing.
async fn find(pages: &UnsubscribePages, token: &str) -> ReachResult<Option<Sent>> {
    let Some(token) = verify(&pages.keyring, token) else {
        return Ok(None);
    };
    let tenant = (pages.tenants)(token.workspace_id.clone())
        .await
        .map_err(ReachError::internal)?;
    let message = reach_messages::Entity::find_by_id(token.message_id)
        .filter(reach_messages::Column::Direction.eq("out"))
        .one(&orm(&tenant.db))
        .await
        .map_err(db_error)?;
    Ok(message.map(|message| Sent {
        db: tenant.db,
        org_id: tenant.clerk_org_id.unwrap_or(token.workspace_id),
        message,
    }))
}

/// Who sent the email: the company in the footer, else the mailbox.
async fn sender_name(sent: &Sent) -> ReachResult<String> {
    let company: Option<Option<String>> = reach_settings::Entity::find()
        .select_only()
        .column(reach_settings::Column::SenderCompanyName)
        .into_tuple()
        .one(&orm(&sent.db))
        .await
        .map_err(db_error)?;
    Ok(company
        .flatten()
        .filter(|name| !name.trim().is_empty())
        .unwrap_or_else(|| sent.message.from_email.clone()))
}

/// Suppresses the recipient and stops their sequences. Safe to repeat.
async fn unsubscribe(pages: &UnsubscribePages, sent: &Sent) -> ReachResult<()> {
    let message = &sent.message;
    let prospect = match &message.prospect_id {
        Some(id) => load_target_prospect(&sent.db, id).await.map_err(db_error)?,
        None => None,
    };
    apply_unsubscribe(
        &sent.db,
        &Target {
            message_id: message.id.clone(),
            sender_email: message.to_email.clone(),
            prospect,
            enrollment_id: message.enrollment_id.clone(),
            campaign_id: message.campaign_id.clone(),
            previous_label: None,
        },
    )
    .await?;
    let events = SystemEvents {
        publisher: &pages.events,
        context: EventContext::new(sent.org_id.clone(), "system", EventSource::System),
    };
    complete_campaign_if_finished(&sent.db, &events, message.campaign_id.as_deref()).await;
    Ok(())
}

async fn show(
    State(pages): State<UnsubscribePages>,
    Path(token): Path<String>,
    headers: HeaderMap,
) -> Response {
    let locale = locale_of(&headers);
    let page = async {
        let Some(sent) = find(&pages, &token).await? else {
            return Ok(unknown(locale));
        };
        let sender = sender_name(&sent).await?;
        let args = [
            ("workspace", sender.as_str()),
            ("email", &mask_email(&sent.message.to_email)),
        ];
        Ok(Page {
            status: StatusCode::OK,
            title: t(locale, "reach.unsubscribe.title").to_owned(),
            body: tf(locale, "reach.unsubscribe.intro", &args),
            button: Some(t(locale, "reach.unsubscribe.title").to_owned()),
        })
    }
    .await;
    answer(page, locale)
}

/// The body (`List-Unsubscribe=One-Click` from a mail client, nothing from
/// the page) is not needed: the signed token is the request.
async fn opt_out(
    State(pages): State<UnsubscribePages>,
    Path(token): Path<String>,
    headers: HeaderMap,
) -> Response {
    let locale = locale_of(&headers);
    let page = async {
        let Some(sent) = find(&pages, &token).await? else {
            return Ok(unknown(locale));
        };
        unsubscribe(&pages, &sent).await?;
        let sender = sender_name(&sent).await?;
        let args = [
            ("workspace", sender.as_str()),
            ("email", &mask_email(&sent.message.to_email)),
        ];
        Ok(Page {
            status: StatusCode::OK,
            title: t(locale, "reach.unsubscribe.doneTitle").to_owned(),
            body: tf(locale, "reach.unsubscribe.doneBody", &args),
            button: None,
        })
    }
    .await;
    answer(page, locale)
}

struct Page {
    status: StatusCode,
    title: String,
    body: String,
    /// The label of the button that posts the form.
    button: Option<String>,
}

fn unknown(locale: Locale) -> Page {
    Page {
        status: StatusCode::NOT_FOUND,
        title: t(locale, "reach.unsubscribe.invalidTitle").to_owned(),
        body: t(locale, "reach.unsubscribe.invalidBody").to_owned(),
        button: None,
    }
}

fn locale_of(headers: &HeaderMap) -> Locale {
    headers
        .get(ACCEPT_LANGUAGE)
        .and_then(|value| value.to_str().ok())
        .and_then(Locale::from_accept_language)
        .unwrap_or_default()
}

fn answer(page: ReachResult<Page>, locale: Locale) -> Response {
    let page = page.unwrap_or_else(|error| {
        tracing::error!(error = %error.message, "[reach-unsubscribe] failed");
        Page {
            status: StatusCode::INTERNAL_SERVER_ERROR,
            title: t(locale, "reach.unsubscribe.errorTitle").to_owned(),
            body: t(locale, "reach.unsubscribe.failed").to_owned(),
            button: None,
        }
    });
    let headers = [
        (
            CONTENT_TYPE,
            HeaderValue::from_static("text/html; charset=utf-8"),
        ),
        (CONTENT_LANGUAGE, HeaderValue::from_static(locale.as_str())),
        (CONTENT_SECURITY_POLICY, HeaderValue::from_static(CSP)),
        (CACHE_CONTROL, HeaderValue::from_static("no-store")),
        (REFERRER_POLICY, HeaderValue::from_static("no-referrer")),
        (X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff")),
        (
            HeaderName::from_static("x-robots-tag"),
            HeaderValue::from_static("noindex"),
        ),
    ];
    (page.status, headers, html(&page, locale)).into_response()
}

fn html(page: &Page, locale: Locale) -> String {
    let title = escape(&page.title);
    let body = escape(&page.body);
    let form = page.button.as_deref().map_or_else(String::new, |label| {
        format!(
            "<form method=\"post\"><button type=\"submit\">{}</button></form>",
            escape(label)
        )
    });
    format!(
        "<!doctype html><html lang=\"{}\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"color-scheme\" content=\"light dark\"><title>{title}</title><style>{STYLE}</style></head><body><main><h1>{title}</h1><p>{body}</p>{form}</main></body></html>",
        locale.as_str()
    )
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// `j***@example.com`: the link may have been forwarded.
fn mask_email(email: &str) -> String {
    match email.split_once('@') {
        Some((local, domain)) => {
            let first: String = local.chars().take(1).collect();
            format!("{first}***@{domain}")
        }
        None => "***".to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_page_escapes_what_the_workspace_wrote() {
        let page = Page {
            status: StatusCode::OK,
            title: "Unsubscribe".to_owned(),
            body: "<script>\"A&B\"</script>".to_owned(),
            button: None,
        };
        let html = html(&page, Locale::EN);
        assert!(html.contains("<p>&lt;script&gt;&quot;A&amp;B&quot;&lt;/script&gt;</p>"));
        assert!(!html.contains("<form"));
    }

    #[test]
    fn addresses_are_masked() {
        assert_eq!(mask_email("jane@bigco.io"), "j***@bigco.io");
        assert_eq!(mask_email("broken"), "***");
    }
}
