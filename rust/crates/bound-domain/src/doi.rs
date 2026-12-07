//! The double opt-in confirmation mail: sent through the `marketing` pool
//! from the workspace's sender, with one button to the portal's confirm page.
//! The page confirms with a POST, so a link scanner that opens the link does
//! not confirm anything.

use std::fmt::Write as _;

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder};
use weldsuite_db::{PgPool, orm};
use weldsuite_i18n::Locale;
use weldsuite_schema::tenant::{bound_settings, bound_topics};

use crate::config::BoundConfig;
use crate::submit::OutgoingMessage;
use crate::tokens::Urls;

/// The words of the mail in one language.
struct Words {
    subject: &'static str,
    /// `{sender}` is replaced.
    intro: &'static str,
    topics: &'static str,
    button: &'static str,
    ignore: &'static str,
    expires: &'static str,
}

/// The words for a settings locale (`nl`, `nl-NL`, `NL_nl`); English when
/// unset or a language without a catalog. The text is `bound.confirmEmail.*`
/// in `packages/core/i18n/src/locales/<locale>/server-bound.ts`.
fn words(locale: Option<&str>) -> Words {
    let locale = Locale::resolve([locale]);
    let text = |part: &str| {
        weldsuite_i18n::lookup(locale, &format!("bound.confirmEmail.{part}")).unwrap_or_default()
    };
    Words {
        subject: text("subject"),
        intro: text("intro"),
        topics: text("topics"),
        button: text("button"),
        ignore: text("ignore"),
        expires: text("expires"),
    }
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// The sender's name in the sentence: the configured name, else the address.
fn sender_label(from_name: Option<&str>, from_email: &str) -> String {
    from_name
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .unwrap_or(from_email)
        .to_owned()
}

struct Mail {
    subject: String,
    html: String,
    text: String,
}

fn compose(
    locale: Option<&str>,
    sender: &str,
    topic_names: &[String],
    postal_address: Option<&str>,
    link: &str,
) -> Mail {
    let words = words(locale);
    let intro = words.intro.replace("{sender}", sender);
    let postal = postal_address.map(str::trim).filter(|a| !a.is_empty());

    let topics_html = if topic_names.is_empty() {
        String::new()
    } else {
        let items = topic_names.iter().fold(String::new(), |mut items, name| {
            let _ = write!(items, "<li>{}</li>", escape(name));
            items
        });
        format!(
            "<p style=\"margin:0 0 8px\">{}</p><ul style=\"margin:0 0 16px;padding-left:20px\">{items}</ul>",
            escape(words.topics)
        )
    };
    let postal_html = postal.map_or_else(String::new, |address| {
        format!(
            "<p style=\"margin:24px 0 0;font-size:12px;color:#6b7280\">{}</p>",
            escape(address).replace('\n', "<br>")
        )
    });
    let html = format!(
        "<!DOCTYPE html><html><body style=\"margin:0;padding:24px;background:#f4f4f5;font-family:Arial,Helvetica,sans-serif;color:#111827\">\
<div style=\"max-width:520px;margin:0 auto;background:#ffffff;padding:32px;border-radius:8px\">\
<p style=\"margin:0 0 16px\">{intro}</p>{topics_html}\
<p style=\"margin:0 0 24px\"><a href=\"{link}\" style=\"display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:6px\">{button}</a></p>\
<p style=\"margin:0 0 8px;font-size:13px;color:#6b7280\">{expires}</p>\
<p style=\"margin:0;font-size:13px;color:#6b7280\">{ignore}</p>{postal_html}\
</div></body></html>",
        intro = escape(&intro),
        link = escape(link),
        button = escape(words.button),
        expires = escape(words.expires),
        ignore = escape(words.ignore),
    );

    let mut text = format!("{intro}\n\n");
    if !topic_names.is_empty() {
        text.push_str(words.topics);
        text.push('\n');
        for name in topic_names {
            text.push_str("- ");
            text.push_str(name);
            text.push('\n');
        }
        text.push('\n');
    }
    let _ = write!(
        text,
        "{}: {link}\n\n{}\n{}\n",
        words.button, words.expires, words.ignore
    );
    if let Some(address) = postal {
        let _ = write!(text, "\n{address}\n");
    }
    Mail {
        subject: words.subject.to_owned(),
        html,
        text,
    }
}

/// Sends the confirmation mail for pending subscriptions through the
/// marketing pool, from the workspace's sender settings, with the link
/// `Urls::confirm_page(token)`. `Ok(false)` when it cannot send (no
/// transport, link domain or sender address, or the MTA refused): the rows
/// stay pending and the caller carries on. Tagged
/// `X-WeldSuite-Tag: bound.<workspace id>.doi`.
///
/// # Errors
/// On a database error reading the settings or topics.
pub async fn send_confirmation(
    db: &PgPool,
    config: &BoundConfig,
    workspace_id: &str,
    email: &str,
    confirm_token: &str,
    topic_ids: &[String],
) -> Result<bool, DbErr> {
    let (Some(transport), Some(link_domain)) = (&config.transport, &config.link_domain) else {
        return Ok(false);
    };
    let conn = orm(db);
    let Some(settings) = bound_settings::Entity::find().one(&conn).await? else {
        return Ok(false);
    };
    let Some(from_email) = settings
        .from_email
        .as_deref()
        .map(str::trim)
        .filter(|from| !from.is_empty())
    else {
        return Ok(false);
    };
    let topic_names: Vec<String> = if topic_ids.is_empty() {
        Vec::new()
    } else {
        bound_topics::Entity::find()
            .filter(bound_topics::Column::Id.is_in(topic_ids.iter().cloned()))
            .order_by_asc(bound_topics::Column::Position)
            .all(&conn)
            .await?
            .into_iter()
            .map(|topic| topic.name)
            .collect()
    };
    let link = Urls::new(link_domain).confirm_page(confirm_token);
    let mail = compose(
        settings.locale.as_deref(),
        &sender_label(settings.from_name.as_deref(), from_email),
        &topic_names,
        settings.postal_address.as_deref(),
        &link,
    );
    let message = OutgoingMessage {
        from_name: settings.from_name.clone(),
        from_email: from_email.to_owned(),
        reply_to: settings.reply_to.clone(),
        to: email.to_owned(),
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
        headers: vec![(
            "X-WeldSuite-Tag".to_owned(),
            format!("bound.{workspace_id}.doi"),
        )],
    };
    match transport.submit(&message).await {
        Ok(_) => Ok(true),
        Err(error) => {
            tracing::warn!(%error, workspace = workspace_id, "[bound] a confirmation mail was not sent");
            Ok(false)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_the_language() {
        assert_eq!(words(Some("nl-NL")).subject, "Bevestig je inschrijving");
        assert_eq!(words(Some("FR")).subject, "Confirmez votre inscription");
        assert_eq!(words(Some("es_ES")).subject, "Confirma tu suscripción");
        assert_eq!(
            words(Some("de")).subject,
            "Please confirm your subscription"
        );
        assert_eq!(words(None).subject, "Please confirm your subscription");
        let english = words(None);
        for part in [
            english.intro,
            english.topics,
            english.button,
            english.ignore,
            english.expires,
        ] {
            assert_ne!(part, "");
        }
        assert!(english.intro.contains("{sender}"));
    }

    #[test]
    fn composes_with_the_link_topics_and_address() {
        let mail = compose(
            Some("nl"),
            "Acme <b>",
            &["News & more".to_owned()],
            Some("Street 1\n1000 AA Town"),
            "https://links.example.eu/confirm/ws_1.abc",
        );
        assert_eq!(mail.subject, "Bevestig je inschrijving");
        assert!(
            mail.html
                .contains("https://links.example.eu/confirm/ws_1.abc")
        );
        assert!(mail.html.contains("News &amp; more"));
        assert!(mail.html.contains("Acme &lt;b&gt;"));
        assert!(mail.html.contains("Street 1<br>1000 AA Town"));
        assert!(
            mail.text
                .contains("https://links.example.eu/confirm/ws_1.abc")
        );
        assert!(mail.text.contains("- News & more"));
        assert!(mail.text.contains("1000 AA Town"));
    }
}
