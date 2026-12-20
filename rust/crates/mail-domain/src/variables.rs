//! `{{variable}}` substitution, for a mail template's render and for a normal
//! send. The compose "Insert variable" button writes `{{first_name}}`,
//! `{{last_name}}`, `{{full_name}}`, `{{email}}` and `{{company}}`; a send to
//! one recipient fills them from that recipient's WeldCRM person (TASK-74).
//!
//! Rules, the same as the template renderer's: a variable with no value
//! becomes the empty string; values put into HTML are escaped. Only a sender
//! who may read WeldCRM people gets CRM values: for anyone else the CRM
//! variables stay as written, since the filled mail lands in their Sent
//! folder (and in a Bcc to themselves).

use std::sync::LazyLock;

use regex::Regex;
use sea_orm::sea_query::{Expr, Func};
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{companies, people, person_companies};

use crate::send::SendInput;
use crate::text::escape_html;

static VARIABLE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}").expect("the variable pattern compiles")
});

/// The variables the compose button offers, and so the only ones a send fills.
pub const SEND_VARIABLES: [&str; 5] = ["first_name", "last_name", "full_name", "email", "company"];

/// `substitute(input, vars, escapeHtml)`: every `{{key}}` for which `lookup`
/// answers `Some`; a `None` answer becomes the empty string when
/// `blank_unknown` is set (the renderer) and is left as written otherwise.
pub fn substitute(
    input: &str,
    lookup: &dyn Fn(&str) -> Option<String>,
    escape: bool,
    blank_unknown: bool,
) -> String {
    VARIABLE
        .replace_all(input, |caps: &regex::Captures<'_>| match lookup(&caps[1]) {
            Some(raw) if escape => escape_html(&raw),
            Some(raw) => raw,
            None if blank_unknown => String::new(),
            None => caps[0].to_owned(),
        })
        .into_owned()
}

/// The values a recipient's CRM person gives the send variables. A field the
/// person doesn't have is `None`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RecipientVariables {
    pub first_name: Option<String>,
    pub last_name: Option<String>,
    pub full_name: Option<String>,
    pub email: Option<String>,
    pub company: Option<String>,
}

impl RecipientVariables {
    /// The value of one of [`SEND_VARIABLES`]: `None` for another name, and
    /// for a field without a value.
    pub fn get(&self, key: &str) -> Option<&str> {
        let value = match key {
            "first_name" => &self.first_name,
            "last_name" => &self.last_name,
            "full_name" => &self.full_name,
            "email" => &self.email,
            "company" => &self.company,
            _ => return None,
        };
        value.as_deref().filter(|v| !v.trim().is_empty())
    }
}

/// Whether `key` is one the send fills.
pub fn is_send_variable(key: &str) -> bool {
    SEND_VARIABLES.contains(&key)
}

/// The send variables named in `parts`, each once, in order of appearance.
pub fn used_send_variables(parts: &[Option<&str>]) -> Vec<String> {
    let mut found: Vec<String> = Vec::new();
    for part in parts.iter().flatten() {
        for caps in VARIABLE.captures_iter(part) {
            let key = &caps[1];
            if is_send_variable(key) && !found.iter().any(|f| f == key) {
                found.push(key.to_owned());
            }
        }
    }
    found
}

/// The recipient's variables: `{{email}}` always from the address, the rest
/// from the live WeldCRM person with that email (case-insensitive) and their
/// current primary company.
///
/// # Errors
///
/// A database error.
pub async fn recipient_variables(db: &PgPool, address: &str) -> Result<RecipientVariables, DbErr> {
    let email = address.trim().to_lowercase();
    let mut values = RecipientVariables {
        email: Some(address.trim().to_owned()),
        ..RecipientVariables::default()
    };
    let conn = orm(db);
    let person = people::Entity::find()
        .filter(sea_orm::ExprTrait::eq(
            Expr::from(Func::lower(Expr::col((
                people::Entity,
                people::Column::Email,
            )))),
            email,
        ))
        .filter(people::Column::DeletedAt.is_null())
        .order_by_asc(people::Column::CreatedAt)
        .one(&conn)
        .await?;
    let Some(person) = person else {
        return Ok(values);
    };
    let part = |text: Option<String>| text.filter(|t| !t.trim().is_empty());
    values.first_name = part(person.first_name);
    values.last_name = part(person.last_name);
    values.full_name = part(person.full_name).or_else(|| part(Some(person.display_name)));
    let link = person_companies::Entity::find()
        .filter(person_companies::Column::PersonId.eq(&person.id))
        .filter(person_companies::Column::EndedAt.is_null())
        .order_by_desc(person_companies::Column::IsPrimary)
        .order_by_asc(person_companies::Column::CreatedAt)
        .all(&conn)
        .await?;
    let ids: Vec<String> = link.into_iter().map(|l| l.company_id).collect();
    let mut company = None;
    if !ids.is_empty() {
        let named: Vec<companies::Model> = companies::Entity::find()
            .filter(companies::Column::Id.is_in(ids.clone()))
            .filter(companies::Column::DeletedAt.is_null())
            .all(&conn)
            .await?;
        // The first of the person's links (primary first) that still exists.
        company = ids
            .iter()
            .find_map(|id| named.iter().find(|c| &c.id == id))
            .map(|c| c.name.clone());
    }
    values.company = part(company);
    Ok(values)
}

/// Fill the send variables of a mail from the CRM person of its recipient,
/// when it has exactly one address in To (Cc and Bcc see the To person's
/// version, as in a mail merge). With several To addresses nothing is filled:
/// there is no one value to put in. Subject and text are filled as written, the
/// HTML with escaped values. A known variable with no value becomes empty; a
/// name outside [`SEND_VARIABLES`] stays as written. Without `crm_access` (the
/// sender may not read WeldCRM people) the CRM is not read and only
/// `{{email}}` is filled.
///
/// # Errors
///
/// A database error, before the input changes.
pub async fn fill_send_input(
    db: &PgPool,
    input: &mut SendInput,
    crm_access: bool,
) -> Result<(), DbErr> {
    let [to] = input.to.as_slice() else {
        return Ok(());
    };
    let used = used_send_variables(&[
        input.subject.as_deref(),
        input.body.as_deref(),
        input.html_body.as_deref(),
    ]);
    if used.is_empty() {
        return Ok(());
    }
    let values = if crm_access {
        recipient_variables(db, to).await?
    } else {
        RecipientVariables {
            email: Some(to.trim().to_owned()),
            ..RecipientVariables::default()
        }
    };
    apply(input, &values, crm_access);
    Ok(())
}

/// Whether a send fills `key`: a send variable, and for one that comes from
/// the CRM only with `crm_access`.
pub fn fills(key: &str, crm_access: bool) -> bool {
    is_send_variable(key) && (crm_access || key == "email")
}

/// [`fill_send_input`] with the values already known.
pub fn apply(input: &mut SendInput, values: &RecipientVariables, crm_access: bool) {
    let lookup =
        |key: &str| fills(key, crm_access).then(|| values.get(key).unwrap_or_default().to_owned());
    for value in [&mut input.subject, &mut input.body].into_iter().flatten() {
        *value = substitute(value, &lookup, false, false);
    }
    if let Some(html) = &mut input.html_body {
        *html = substitute(html, &lookup, true, false);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(to: &[&str]) -> SendInput {
        SendInput {
            to: to.iter().map(|t| (*t).to_owned()).collect(),
            cc: None,
            bcc: None,
            subject: Some("Hello {{first_name}}".to_owned()),
            body: Some("Hi {{ first_name }} from {{company}} {{other}}".to_owned()),
            html_body: Some("<p>Hi {{full_name}} at {{company}}</p>".to_owned()),
            reply_to: None,
            in_reply_to: None,
            references: None,
            attachments: Vec::new(),
            idempotency_key: None,
            from_address: None,
        }
    }

    fn jane() -> RecipientVariables {
        RecipientVariables {
            first_name: Some("Jane".to_owned()),
            last_name: Some("Doe".to_owned()),
            full_name: Some("Jane <Doe>".to_owned()),
            email: Some("jane@acme.test".to_owned()),
            company: None,
        }
    }

    #[test]
    fn fills_subject_text_and_escaped_html() {
        let mut mail = input(&["jane@acme.test"]);
        apply(&mut mail, &jane(), true);
        assert_eq!(mail.subject.as_deref(), Some("Hello Jane"));
        assert_eq!(mail.body.as_deref(), Some("Hi Jane from  {{other}}"));
        assert_eq!(
            mail.html_body.as_deref(),
            Some("<p>Hi Jane &lt;Doe&gt; at </p>")
        );
    }

    #[test]
    fn without_crm_access_only_email_is_filled() {
        let mut mail = input(&["jane@acme.test"]);
        mail.subject = Some("For {{email}}: {{first_name}}".to_owned());
        apply(&mut mail, &jane(), false);
        assert_eq!(
            mail.subject.as_deref(),
            Some("For jane@acme.test: {{first_name}}")
        );
        assert_eq!(
            mail.body.as_deref(),
            Some("Hi {{ first_name }} from {{company}} {{other}}")
        );
        assert!(fills("email", false));
        assert!(!fills("company", false));
        assert!(fills("company", true));
        assert!(!fills("other", true));
    }

    #[test]
    fn email_is_always_available() {
        let values = RecipientVariables {
            email: Some("x@y.test".to_owned()),
            ..RecipientVariables::default()
        };
        assert_eq!(values.get("email"), Some("x@y.test"));
        assert_eq!(values.get("first_name"), None);
    }

    #[test]
    fn lists_only_send_variables_once() {
        let used = used_send_variables(&[Some("{{company}} {{foo}} {{company}}"), None]);
        assert_eq!(used, vec!["company".to_owned()]);
    }
}
