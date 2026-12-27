//! The WeldCRM side of WeldPanel's links (ADR PANEL-017): which WeldCRM
//! people and companies the caller may see, a record by id, and the
//! automatic matches. A tracked user matches the oldest live WeldCRM person
//! with its email as primary address, else as an alternate one; a group
//! matches the company its type's match property points at (ADR PANEL-008):
//! the website host or email domain, else the name.
//!
//! WeldPanel only reads WeldCRM's tables here; it writes none of them.

use std::sync::LazyLock;

use regex::Regex;
use sea_orm::sea_query::{Expr, Func, SimpleExpr};
use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, Order, QueryFilter, QueryOrder, QuerySelect,
};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::permission_keys::{
    COMPANIES_READ, COMPANIES_SCOPE_ALL, COMPANIES_UPDATE, PEOPLE_READ, PEOPLE_SCOPE_ALL,
    PEOPLE_UPDATE,
};
use weldsuite_db::{PgPool, orm};
use weldsuite_panel_domain::js;
use weldsuite_permissions::Permissions;
use weldsuite_schema::tenant::{companies, people};

use crate::Caller;

/// Companies whose website or email mentions a domain, checked one by one.
const COMPANY_CANDIDATES: u64 = 20;

/// The WeldCRM side of a link: a person for a tracked user, a company for a group.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum CrmKind {
    Person,
    Company,
}

impl CrmKind {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Person => "person",
            Self::Company => "company",
        }
    }
}

/// What the caller may see of one kind of record: everything, or only their
/// own (`owner_id`) without the kind's `scope:all`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CrmScope {
    owner: Option<String>,
}

impl CrmScope {
    /// Every record, whoever owns it: for the server's own work, such as the
    /// usage check. What a member sees of it is checked when they look.
    pub(crate) fn everything() -> Self {
        Self { owner: None }
    }

    fn sees(&self, owner_id: Option<&str>) -> bool {
        self.owner
            .as_deref()
            .is_none_or(|owner| owner_id == Some(owner))
    }
}

/// `None` without the kind's read permission (`people:read`,
/// `companies:read`), else what the caller may see.
pub(crate) fn crm_scope(
    caller: &Caller,
    permissions: &Permissions,
    kind: CrmKind,
) -> Option<CrmScope> {
    let (read, all) = match kind {
        CrmKind::Person => (PEOPLE_READ, PEOPLE_SCOPE_ALL),
        CrmKind::Company => (COMPANIES_READ, COMPANIES_SCOPE_ALL),
    };
    if !permissions.has_any(&[read]) {
        return None;
    }
    if permissions.has_any(&[all]) {
        return Some(CrmScope { owner: None });
    }
    (!caller.user_id.is_empty()).then(|| CrmScope {
        owner: Some(caller.user_id.clone()),
    })
}

/// May link a profile to this kind of record, or turn a match down
/// (`people:update`, `companies:update`).
pub(crate) fn may_link(permissions: &Permissions, kind: CrmKind) -> bool {
    let update = match kind {
        CrmKind::Person => PEOPLE_UPDATE,
        CrmKind::Company => COMPANIES_UPDATE,
    };
    permissions.has_any(&[update])
}

/// A WeldCRM person or company as WeldPanel shows it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CrmRecord {
    pub(crate) kind: CrmKind,
    pub(crate) id: String,
    pub(crate) name: String,
    /// A person's email.
    pub(crate) email: Option<String>,
    /// A company's website host.
    pub(crate) domain: Option<String>,
}

impl CrmRecord {
    /// `PanelCrmRecordDto`.
    pub(crate) fn to_json(&self) -> Value {
        json!({
            "kind": self.kind.as_str(),
            "id": self.id,
            "name": self.name,
            "email": self.email,
            "domain": self.domain,
        })
    }
}

/// What [`load_record`] found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Found {
    Visible(CrmRecord),
    /// Live, but not the caller's to see.
    Hidden,
    /// Deleted, or never there.
    Gone,
}

/// `(id, display_name, email, owner_id, deleted)` of a person.
type PersonRow = (String, String, Option<String>, Option<String>, bool);
/// `(id, display_name, website, owner_id, deleted)` of a company.
type CompanyRow = (String, String, Option<String>, Option<String>, bool);

fn person_record(id: String, name: String, email: Option<String>) -> CrmRecord {
    CrmRecord {
        kind: CrmKind::Person,
        id,
        name,
        email,
        domain: None,
    }
}

fn company_record(id: String, name: String, website: Option<&str>) -> CrmRecord {
    CrmRecord {
        kind: CrmKind::Company,
        id,
        name,
        email: None,
        domain: domain_of(website),
    }
}

/// `deleted_at IS NOT NULL` as a column.
fn deleted(column: impl ColumnTrait) -> SimpleExpr {
    column.is_not_null()
}

/// The record `id` of `kind`, and whether the caller may see it (`scope`
/// `None`: they may see none of that kind).
pub(crate) async fn load_record(
    db: &PgPool,
    kind: CrmKind,
    id: &str,
    scope: Option<&CrmScope>,
) -> Result<Found, DbErr> {
    let conn = orm(db);
    let (record, owner) = match kind {
        CrmKind::Person => {
            let row: Option<PersonRow> = people::Entity::find_by_id(id)
                .select_only()
                .columns([
                    people::Column::Id,
                    people::Column::DisplayName,
                    people::Column::Email,
                    people::Column::OwnerId,
                ])
                .expr(deleted(people::Column::DeletedAt))
                .into_tuple()
                .one(&conn)
                .await?;
            match row {
                Some((id, name, email, owner, false)) => (person_record(id, name, email), owner),
                _ => return Ok(Found::Gone),
            }
        }
        CrmKind::Company => {
            let row: Option<CompanyRow> = companies::Entity::find_by_id(id)
                .select_only()
                .columns([
                    companies::Column::Id,
                    companies::Column::DisplayName,
                    companies::Column::Website,
                    companies::Column::OwnerId,
                ])
                .expr(deleted(companies::Column::DeletedAt))
                .into_tuple()
                .one(&conn)
                .await?;
            match row {
                Some((id, name, website, owner, false)) => {
                    (company_record(id, name, website.as_deref()), owner)
                }
                _ => return Ok(Found::Gone),
            }
        }
    };
    Ok(match scope {
        Some(scope) if scope.sees(owner.as_deref()) => Found::Visible(record),
        _ => Found::Hidden,
    })
}

/// A live person's addresses, primary first, trimmed, lower-cased and
/// without repeats: the emails their tracked users can carry.
pub(crate) async fn person_emails(db: &PgPool, id: &str) -> Result<Vec<String>, DbErr> {
    let row: Option<(Option<String>, Option<Value>)> = people::Entity::find_by_id(id)
        .select_only()
        .columns([people::Column::Email, people::Column::AlternateEmails])
        .filter(people::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(db))
        .await?;
    let Some((email, alternates)) = row else {
        return Ok(Vec::new());
    };
    let alternates = match alternates {
        Some(Value::Array(items)) => items,
        _ => Vec::new(),
    };
    let mut out: Vec<String> = Vec::new();
    let candidates =
        email
            .into_iter()
            .chain(alternates.into_iter().filter_map(|item| match item {
                Value::String(text) => Some(text),
                _ => None,
            }));
    for candidate in candidates {
        let address = js::trim(&candidate).to_lowercase();
        if address.contains('@') && !out.contains(&address) {
            out.push(address);
        }
    }
    Ok(out)
}

/// `people.alternate_emails` holds `address` (trimmed, any case). The `CASE`
/// keeps a value that is not an array away from the function that reads one.
fn alternate_email_is(address: &str) -> SimpleExpr {
    Expr::cust_with_values(
        "CASE WHEN jsonb_typeof(\"people\".\"alternate_emails\") = 'array' THEN EXISTS \
         (SELECT 1 FROM jsonb_array_elements_text(\"people\".\"alternate_emails\") AS alternate(address) \
         WHERE lower(btrim(alternate.address)) = $1) ELSE false END",
        [address],
    )
}

/// `lower(people.email) = address`.
fn primary_email_is(address: &str) -> SimpleExpr {
    sea_orm::ExprTrait::eq(
        Func::lower(Expr::col((people::Entity, people::Column::Email))),
        address,
    )
}

/// The automatic match of a tracked user's email: the oldest live person the
/// caller may see with it as primary address, else as an alternate one.
pub(crate) async fn match_person(
    db: &PgPool,
    email: &str,
    scope: &CrmScope,
) -> Result<Option<CrmRecord>, DbErr> {
    let address = js::trim(email).to_lowercase();
    if !address.contains('@') {
        return Ok(None);
    }
    let mut find = people::Entity::find()
        .select_only()
        .columns([
            people::Column::Id,
            people::Column::DisplayName,
            people::Column::Email,
        ])
        .filter(people::Column::DeletedAt.is_null())
        .filter(
            Condition::any()
                .add(primary_email_is(&address))
                .add(alternate_email_is(&address)),
        );
    if let Some(owner) = scope.owner.as_deref() {
        find = find.filter(people::Column::OwnerId.eq(owner));
    }
    let row: Option<(String, String, Option<String>)> = find
        .order_by(
            Into::<SimpleExpr>::into(Expr::case(primary_email_is(&address), 0).finally(1)),
            Order::Asc,
        )
        .order_by_asc(people::Column::CreatedAt)
        .order_by_asc(people::Column::Id)
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(row.map(|(id, name, email)| person_record(id, name, email)))
}

static DOMAIN: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")
        .expect("a valid pattern")
});

/// `domainOf`: `acme.com` from `acme.com`, `https://www.acme.com/about` or
/// `ceo@acme.com`; `None` when the value is none of those.
pub(crate) fn domain_of(value: Option<&str>) -> Option<String> {
    let text = js::trim(value.unwrap_or_default()).to_lowercase();
    if text.is_empty() || text.chars().any(js::is_js_whitespace) {
        return None;
    }
    let candidate = match text.rfind('@') {
        Some(at) if !text.contains("://") => &text[at + 1..],
        _ => text.as_str(),
    };
    let has_scheme = {
        let mut chars = candidate.chars();
        chars.next().is_some_and(|c| c.is_ascii_lowercase())
            && candidate.split_once("://").is_some_and(|(scheme, _)| {
                scheme.chars().all(|c| {
                    c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '+' | '.' | '-')
                })
            })
    };
    let url = if has_scheme {
        candidate.to_owned()
    } else {
        format!("https://{candidate}")
    };
    let parsed = url::Url::parse(&url).ok()?;
    let host = parsed.host_str()?;
    let host = host.strip_prefix("www.").unwrap_or(host);
    DOMAIN.is_match(host).then(|| host.to_owned())
}

/// `escapeLike`: `\`, `%` and `_` escaped with a backslash.
pub(crate) fn escape_like(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for c in value.chars() {
        if matches!(c, '\\' | '%' | '_') {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// `(id, display_name, website, email)` of a company.
type CompanyMatchRow = (String, String, Option<String>, Option<String>);

/// `matchCrmCompany`: a live company the caller may see whose website host
/// or email domain is the value's domain, else whose name or display name
/// equals the value (case-insensitive). Oldest first on ties.
pub(crate) async fn match_company(
    db: &PgPool,
    value: &str,
    scope: &CrmScope,
) -> Result<Option<CrmRecord>, DbErr> {
    let needle = js::trim(value);
    if needle.is_empty() {
        return Ok(None);
    }
    let conn = orm(db);
    // Live companies the caller may see, oldest first.
    let live_companies = || {
        let mut find = companies::Entity::find()
            .select_only()
            .columns([
                companies::Column::Id,
                companies::Column::DisplayName,
                companies::Column::Website,
                companies::Column::Email,
            ])
            .filter(companies::Column::DeletedAt.is_null());
        if let Some(owner) = scope.owner.as_deref() {
            find = find.filter(companies::Column::OwnerId.eq(owner));
        }
        find.order_by_asc(companies::Column::CreatedAt)
            .order_by_asc(companies::Column::Id)
    };
    let found =
        |row: &CompanyMatchRow| company_record(row.0.clone(), row.1.clone(), row.2.as_deref());
    if let Some(domain) = domain_of(Some(needle)) {
        let like = escape_like(&domain);
        let candidates: Vec<CompanyMatchRow> = live_companies()
            .filter(
                Condition::any()
                    .add(companies::Column::Website.ilike(format!("%{like}%")))
                    .add(companies::Column::Email.ilike(format!("%@{like}"))),
            )
            .limit(COMPANY_CANDIDATES)
            .into_tuple()
            .all(&conn)
            .await?;
        let hit = candidates
            .iter()
            .find(|c| domain_of(c.2.as_deref()).as_deref() == Some(domain.as_str()))
            .or_else(|| {
                candidates.iter().find(|c| {
                    c.3.is_some() && domain_of(c.3.as_deref()).as_deref() == Some(domain.as_str())
                })
            });
        if let Some(hit) = hit {
            return Ok(Some(found(hit)));
        }
    }
    let lower = needle.to_lowercase();
    let lowered = |column: companies::Column| {
        sea_orm::ExprTrait::eq(Func::lower(Expr::col(column)), lower.as_str())
    };
    let by_name: Option<CompanyMatchRow> = live_companies()
        .filter(
            Condition::any()
                .add(lowered(companies::Column::DisplayName))
                .add(lowered(companies::Column::Name)),
        )
        .into_tuple()
        .one(&conn)
        .await?;
    Ok(by_name.as_ref().map(found))
}

/// A company's domains (website host, email domain) and lower-cased names:
/// what a group's match property can hold for it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct CompanyKeys {
    pub(crate) domains: Vec<String>,
    pub(crate) names: Vec<String>,
}

/// [`CompanyKeys`] of a live company.
pub(crate) async fn company_keys(db: &PgPool, id: &str) -> Result<CompanyKeys, DbErr> {
    let row: Option<(String, String, Option<String>, Option<String>)> =
        companies::Entity::find_by_id(id)
            .select_only()
            .columns([
                companies::Column::DisplayName,
                companies::Column::Name,
                companies::Column::Website,
                companies::Column::Email,
            ])
            .filter(companies::Column::DeletedAt.is_null())
            .into_tuple()
            .one(&orm(db))
            .await?;
    let mut keys = CompanyKeys::default();
    let Some((display_name, name, website, email)) = row else {
        return Ok(keys);
    };
    for domain in [domain_of(website.as_deref()), domain_of(email.as_deref())]
        .into_iter()
        .flatten()
    {
        if !keys.domains.contains(&domain) {
            keys.domains.push(domain);
        }
    }
    for name in [display_name, name] {
        let name = js::trim(&name).to_lowercase();
        if !name.is_empty() && !keys.names.contains(&name) {
            keys.names.push(name);
        }
    }
    Ok(keys)
}

/// The text a group's match property holds: a string, or a number as
/// JavaScript prints it; `None` for anything else.
pub(crate) fn match_value(properties: &Map<String, Value>, property: &str) -> Option<String> {
    match properties.get(property)? {
        Value::String(text) => Some(text.clone()),
        Value::Number(number) => Some(js::number_text(number.as_f64().unwrap_or(f64::NAN))),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_domain_from_a_host_a_url_or_an_email() {
        assert_eq!(domain_of(Some("acme.com")).as_deref(), Some("acme.com"));
        assert_eq!(
            domain_of(Some("https://www.Acme.com/about")).as_deref(),
            Some("acme.com")
        );
        assert_eq!(
            domain_of(Some("ceo@acme.co.uk")).as_deref(),
            Some("acme.co.uk")
        );
        assert_eq!(domain_of(Some("Acme Inc.")), None);
        assert_eq!(domain_of(Some("acme")), None);
        assert_eq!(domain_of(Some("")), None);
        assert_eq!(domain_of(None), None);
    }

    #[test]
    fn escapes_what_like_reads_as_a_pattern() {
        assert_eq!(escape_like("a_b%c\\d"), "a\\_b\\%c\\\\d");
        assert_eq!(escape_like("acme.com"), "acme.com");
    }

    #[test]
    fn a_scope_sees_everything_or_only_its_owner() {
        let all = CrmScope::everything();
        assert!(all.sees(None));
        assert!(all.sees(Some("u1")));
        let own = CrmScope {
            owner: Some("u1".to_owned()),
        };
        assert!(own.sees(Some("u1")));
        assert!(!own.sees(Some("u2")));
        assert!(!own.sees(None));
    }

    #[test]
    fn a_match_value_is_text_or_a_number() {
        let properties: Map<String, Value> = serde_json::from_value(json!({
            "domain": "acme.com",
            "seats": 12,
            "paid": true,
        }))
        .expect("an object");
        assert_eq!(
            match_value(&properties, "domain").as_deref(),
            Some("acme.com")
        );
        assert_eq!(match_value(&properties, "seats").as_deref(), Some("12"));
        assert_eq!(match_value(&properties, "paid"), None);
        assert_eq!(match_value(&properties, "missing"), None);
    }
}
