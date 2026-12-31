//! Workspace slugs (`workspace-worker/src/lib/slug.ts` and
//! `@weldsuite/app-api-client/schemas/workspace-slug`): derived from the
//! workspace's name, unique among the workspaces.

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use unicode_normalization::UnicodeNormalization;
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::master::workspaces;

const MAX_BASE_LENGTH: usize = 40;
const FALLBACK_SLUG: &str = "workspace";
const SUFFIX_LENGTH: usize = 5;

/// `RESERVED_WORKSPACE_SLUGS`: words the platform uses at the root of a URL
/// (module crates don't share code; a test checks it against the TypeScript
/// list, as `core-team`'s copy does).
const RESERVED_SLUGS: &[&str] = &[
    "www",
    "app",
    "api",
    "admin",
    "mail",
    "support",
    "help",
    "test",
    "agents",
    "apps",
    "appstore",
    "auth",
    "browser-panel",
    "call-room",
    "cli-auth",
    "documents",
    "invite",
    "new-chat",
    "new-tab",
    "objects",
    "onboarding",
    "preview",
    "settings",
    "shared-tabs",
    "social",
    "welcome",
    "weldads",
    "weldboard",
    "weldbooks",
    "weldbound",
    "weldcalendar",
    "weldcall",
    "weldchat",
    "weldcommerce",
    "weldconnect",
    "weldcrm",
    "welddata",
    "welddesk",
    "welddocs",
    "welddrive",
    "weldflow",
    "weldforms",
    "weldhost",
    "weldhr",
    "weldinsights",
    "weldknow",
    "weldmail",
    "weldmeet",
    "weldmerge",
    "weldpanel",
    "weldpass",
    "weldphotos",
    "weldreach",
    "weldsheets",
    "weldsign",
    "weldslides",
    "weldsocial",
    "weldstash",
    "weldvpn",
    "app-store",
    "assets",
    "email",
    "logos",
    "models",
    "sounds",
];

/// `SLUG_REGEX`: `^[a-z][a-z0-9-]{1,61}[a-z0-9]$`.
pub(crate) fn slug_format(slug: &str) -> bool {
    let bytes = slug.as_bytes();
    let n = bytes.len();
    (3..=63).contains(&n)
        && bytes[0].is_ascii_lowercase()
        && (bytes[n - 1].is_ascii_lowercase() || bytes[n - 1].is_ascii_digit())
        && bytes[1..n - 1]
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
}

/// `isReservedWorkspaceSlug`.
pub(crate) fn is_reserved(slug: &str) -> bool {
    RESERVED_SLUGS.contains(&slug.to_lowercase().as_str())
}

/// `slugifyWorkspaceName`: "QA Test 2026-09-29" → `qa-test-2026-09-29`.
/// Always a valid slug that isn't reserved; uniqueness is the caller's.
pub fn slugify_workspace_name(name: &str) -> String {
    let folded: String = name
        .nfkd()
        .filter(|c| !('\u{300}'..='\u{36f}').contains(c))
        .collect::<String>()
        .to_lowercase();
    let mut dashed = String::with_capacity(folded.len());
    let mut in_gap = false;
    for c in folded.chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            dashed.push(c);
            in_gap = false;
        } else if !in_gap {
            dashed.push('-');
            in_gap = true;
        }
    }
    let trimmed = dashed.trim_matches('-');
    let cut: String = trimmed.chars().take(MAX_BASE_LENGTH).collect();
    let mut slug = cut.trim_end_matches('-').to_owned();
    if slug.is_empty() {
        return FALLBACK_SLUG.to_owned();
    }
    if !slug.starts_with(|c: char| c.is_ascii_lowercase()) || slug.len() < 3 || is_reserved(&slug) {
        slug = format!("{FALLBACK_SLUG}-{slug}");
    }
    if slug_format(&slug) {
        slug
    } else {
        FALLBACK_SLUG.to_owned()
    }
}

/// `withRandomSuffix`: `slug-` and five random lowercase letters or digits.
pub fn with_random_suffix(slug: &str) -> String {
    format!(
        "{slug}-{}",
        weldsuite_kit::random_string(SUFFIX_LENGTH, "0123456789abcdefghijklmnopqrstuvwxyz")
    )
}

/// A workspace already has `slug`.
async fn taken(master: &PgPool, slug: &str) -> Result<bool, DbErr> {
    let found: Option<String> = workspaces::Entity::find()
        .select_only()
        .column(workspaces::Column::Id)
        .filter(workspaces::Column::Slug.eq(slug))
        .into_tuple()
        .one(&orm(master))
        .await?;
    Ok(found.is_some())
}

/// `resolveUniqueSlug`: `base` (or the slug derived from it when it isn't
/// one, or is reserved), then with the workspace id's tail, then counted.
pub(crate) async fn resolve_unique_slug(
    master: &PgPool,
    requested: &str,
    workspace_id: &str,
) -> Result<String, DbErr> {
    let base = if slug_format(requested) && !is_reserved(requested) {
        requested.to_owned()
    } else {
        slugify_workspace_name(requested)
    };
    let tail: String = {
        let chars: Vec<char> = workspace_id.chars().collect();
        chars[chars.len().saturating_sub(6)..].iter().collect()
    };
    for candidate in [base.clone(), format!("{base}-{tail}")] {
        if !taken(master, &candidate).await? {
            return Ok(candidate);
        }
    }
    for i in 2..100 {
        let candidate = format!("{base}-{tail}-{i}");
        if !taken(master, &candidate).await? {
            return Ok(candidate);
        }
    }
    Ok(format!("{base}-{workspace_id}"))
}

/// `pickNewOrgSlug`: the name's slug, else with a random suffix (five tries).
pub(crate) async fn pick_new_org_slug(master: &PgPool, name: &str) -> Result<String, DbErr> {
    let base = slugify_workspace_name(name);
    let mut candidate = base.clone();
    for _ in 0..5 {
        if !taken(master, &candidate).await? {
            return Ok(candidate);
        }
        candidate = with_random_suffix(&base);
    }
    Ok(candidate)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slugs_from_names() {
        assert_eq!(
            slugify_workspace_name("QA Test 2026-09-29"),
            "qa-test-2026-09-29"
        );
        assert_eq!(slugify_workspace_name("Café Zoë"), "cafe-zoe");
        assert_eq!(slugify_workspace_name("  --  "), "workspace");
        assert_eq!(slugify_workspace_name("42"), "workspace-42");
        assert_eq!(slugify_workspace_name("Admin"), "workspace-admin");
        assert_eq!(slugify_workspace_name("ab"), "workspace-ab");
        let long = slugify_workspace_name(&"abc ".repeat(20));
        assert!(
            long.len() <= MAX_BASE_LENGTH && !long.ends_with('-'),
            "{long}"
        );
        let suffixed = with_random_suffix("acme");
        assert!(
            suffixed.starts_with("acme-") && suffixed.len() == 10,
            "{suffixed}"
        );
        assert!(slug_format(&suffixed));
        assert_eq!(slugify_workspace_name("Test"), "workspace-test");
    }

    #[test]
    fn reserved_slugs_match_the_typescript_list() {
        let source = include_str!(
            "../../../../packages/clients/app-api-client/src/schemas/workspace-slug.ts"
        );
        let mut typescript = typescript_reserved_slugs(source);
        let mut rust: Vec<&str> = RESERVED_SLUGS.to_vec();
        typescript.sort_unstable();
        rust.sort_unstable();
        assert_eq!(rust, typescript);
    }

    /// The entries of `RESERVED_WORKSPACE_SLUGS`, comments left out.
    fn typescript_reserved_slugs(source: &str) -> Vec<&str> {
        let (_, rest) = source
            .split_once("RESERVED_WORKSPACE_SLUGS: readonly string[] = [")
            .expect("RESERVED_WORKSPACE_SLUGS in workspace-slug.ts");
        let (list, _) = rest.split_once("];").expect("the list's closing bracket");
        list.lines()
            .map(|line| line.split("//").next().unwrap_or_default().trim())
            .filter(|entry| !entry.is_empty())
            .map(|entry| entry.trim_end_matches(',').trim_matches('\''))
            .collect()
    }
}
