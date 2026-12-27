//! Where a forward sends a visitor: the target address as it is stored, the
//! `Location` a request gets, and whether forwards lead back to themselves.

use std::collections::HashSet;

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter};
use url::Url;
use weldsuite_custom_domains::normalize_host;
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::master::domain_forwards;

/// The longest target address.
pub(super) const MAX_TARGET: usize = 2048;
/// How many forwards in a row are followed; a longer chain is refused, as
/// browsers give up on one too.
const MAX_CHAIN: usize = 10;

/// A target address as stored: an absolute `http` or `https` URL without a
/// user name or password, its host in ASCII. `None` for anything else.
pub(super) fn normalized(raw: &str) -> Option<String> {
    let url = Url::parse(raw.trim()).ok()?;
    let plain = matches!(url.scheme(), "http" | "https")
        && url.host_str().is_some_and(|host| !host.is_empty())
        && url.username().is_empty()
        && url.password().is_none();
    let text = String::from(url);
    (plain && text.len() <= MAX_TARGET).then_some(text)
}

/// The `Location` of a request for `path_and_query`: the target as it is, or
/// with `keep_path` the request's path after the target's and both queries.
pub(super) fn location(target: &str, keep_path: bool, path_and_query: &str) -> String {
    if !keep_path {
        return target.to_owned();
    }
    let (rest, fragment) = target
        .split_once('#')
        .map_or((target, None), |(rest, fragment)| (rest, Some(fragment)));
    let (base, own_query) = rest
        .split_once('?')
        .map_or((rest, None), |(base, query)| (base, Some(query)));
    let (path, query) = path_and_query
        .split_once('?')
        .map_or((path_and_query, None), |(path, query)| (path, Some(query)));
    // The target itself, not the target with a slash added, for `/`.
    let mut location = match path.trim_start_matches('/') {
        "" | "*" => base.to_owned(),
        path => format!("{}/{path}", base.trim_end_matches('/')),
    };
    let queries: Vec<&str> = [own_query, query]
        .into_iter()
        .flatten()
        .filter(|query| !query.is_empty())
        .collect();
    if !queries.is_empty() {
        location.push('?');
        location.push_str(&queries.join("&"));
    }
    if let Some(fragment) = fragment {
        location.push('#');
        location.push_str(fragment);
    }
    location
}

fn host_of(target: &str) -> Option<String> {
    Url::parse(target)
        .ok()
        .and_then(|url| url.host_str().map(normalize_host))
}

/// Whether forwarding `hostnames` to `target` would send a visitor round in
/// circles, through the other forwards of the install.
pub(super) async fn leads_back(
    master: &PgPool,
    hostnames: &[String],
    target: &str,
) -> Result<bool, DbErr> {
    let mut seen: HashSet<String> = hostnames.iter().cloned().collect();
    let mut next = host_of(target);
    for _ in 0..MAX_CHAIN {
        let Some(host) = next else {
            return Ok(false);
        };
        if !seen.insert(host.clone()) {
            return Ok(true);
        }
        let Some(row) = domain_forwards::Entity::find()
            .filter(domain_forwards::Column::Hostname.eq(host))
            .one(&orm(master))
            .await?
        else {
            return Ok(false);
        };
        next = host_of(&row.target_url);
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::{location, normalized};

    #[test]
    fn targets_are_plain_web_addresses() {
        assert_eq!(
            normalized(" https://New.example.nl ").as_deref(),
            Some("https://new.example.nl/")
        );
        assert_eq!(
            normalized("http://new.nl/shop?a=1#top").as_deref(),
            Some("http://new.nl/shop?a=1#top")
        );
        assert_eq!(
            normalized("https://münchen.de/").as_deref(),
            Some("https://xn--mnchen-3ya.de/")
        );
        for bad in [
            "new.nl",
            "javascript:alert(1)",
            "ftp://new.nl",
            "https://me:secret@new.nl",
            "https://me@new.nl",
            "https://",
            "",
        ] {
            assert_eq!(normalized(bad), None, "{bad}");
        }
        assert_eq!(
            normalized(&format!("https://new.nl/{}", "a".repeat(2048))),
            None
        );
        // Nothing that could end the header.
        assert_eq!(
            normalized("https://new.nl/\r\nset-cookie: a=b")
                .as_deref()
                .map(|url| url.contains(['\r', '\n'])),
            Some(false)
        );
    }

    #[test]
    fn the_path_and_query_come_along() {
        for (target, asked, expected) in [
            ("https://new.nl/", "/", "https://new.nl/"),
            ("https://new.nl/", "/a/b?c=d", "https://new.nl/a/b?c=d"),
            ("https://new.nl/shop", "/", "https://new.nl/shop"),
            ("https://new.nl/shop", "/a/", "https://new.nl/shop/a/"),
            ("https://new.nl/shop/", "/a", "https://new.nl/shop/a"),
            (
                "https://new.nl/?ref=old#top",
                "/a?b=1",
                "https://new.nl/a?ref=old&b=1#top",
            ),
            // Never another host.
            (
                "https://new.nl/",
                "//evil.test/a",
                "https://new.nl/evil.test/a",
            ),
            (
                "https://new.nl/",
                "/@evil.test",
                "https://new.nl/@evil.test",
            ),
        ] {
            assert_eq!(location(target, true, asked), expected, "{target} {asked}");
        }
    }

    #[test]
    fn without_the_path_every_address_goes_to_the_target() {
        assert_eq!(
            location("https://new.nl/moved?x=1", false, "/a/b?c=d"),
            "https://new.nl/moved?x=1"
        );
    }
}
