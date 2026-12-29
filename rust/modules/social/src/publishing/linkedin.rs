//! `LinkedIn`'s Community Management API: the Pages a member administers.

use serde_json::{Value, json};
use time::{Duration, OffsetDateTime};
use weldsuite_ports::{HttpRequest, HttpResponse, OutboundHttp};
use weldsuite_schema::tenant::enums::SocialPlatform;

use super::{
    AppKeys, Found, Outgoing, Picture, Posted, Problem, Tokens, authorize_url, form_request, send,
    text,
};

const API: &str = "https://api.linkedin.com/rest";
const AUTHORIZE: &str = "https://www.linkedin.com/oauth/v2/authorization";
const TOKEN: &str = "https://www.linkedin.com/oauth/v2/accessToken";
const SCOPES: &str = "r_organization_admin w_organization_social";
/// `LinkedIn` keeps a version for at least a year.
const VERSION: &str = "202605";
const ORGANIZATION: &str = "urn:li:organization:";
/// The roles that may post for a Page.
const ROLES: [&str; 3] = ["ADMINISTRATOR", "CONTENT_ADMINISTRATOR", "CONTENT_ADMIN"];
/// The largest picture that is read to be sent on.
const PICTURE_LIMIT: usize = 20 * 1024 * 1024;
/// A token this close to its end is renewed first.
const RENEW_BEFORE: Duration = Duration::days(2);

pub(super) fn authorize(keys: &AppKeys, redirect: &str, state: &str) -> String {
    authorize_url(AUTHORIZE, keys, redirect, state, SCOPES)
}

fn refusal(response: &HttpResponse) -> Problem {
    if response.status == 401 {
        return Problem::Reconnect;
    }
    let body: Value = serde_json::from_slice(&response.body).unwrap_or(Value::Null);
    Problem::Refused(
        text(&body, "message")
            .or_else(|| text(&body, "error_description"))
            .unwrap_or_else(|| format!("HTTP {}", response.status)),
    )
}

async fn call(
    http: &OutboundHttp,
    request: HttpRequest,
    token: &str,
) -> Result<HttpResponse, Problem> {
    let request = request
        .header("authorization", format!("Bearer {token}"))
        .header("linkedin-version", VERSION)
        .header("x-restli-protocol-version", "2.0.0");
    let response = send(http, request).await?;
    if (200..300).contains(&response.status) {
        Ok(response)
    } else {
        Err(refusal(&response))
    }
}

async fn read(http: &OutboundHttp, request: HttpRequest, token: &str) -> Result<Value, Problem> {
    let response = call(http, request, token).await?;
    serde_json::from_slice(&response.body).map_err(|_| Problem::Unreachable)
}

async fn tokens(
    http: &OutboundHttp,
    keys: &AppKeys,
    grant: &[(&str, &str)],
) -> Result<Tokens, Problem> {
    let mut fields = vec![
        ("client_id", keys.id.as_str()),
        ("client_secret", keys.secret.as_str()),
    ];
    fields.extend_from_slice(grant);
    let response = send(http, form_request(TOKEN.to_owned(), &fields)).await?;
    if response.status != 200 {
        return Err(refusal(&response));
    }
    let body: Value = serde_json::from_slice(&response.body).unwrap_or(Value::Null);
    Tokens::read(&body).ok_or_else(|| Problem::Refused("no access token".to_owned()))
}

/// New tokens for ones that are about to expire, when `LinkedIn` gave a refresh
/// token (it doesn't to every app).
pub(super) async fn renew(
    http: &OutboundHttp,
    keys: &AppKeys,
    held: &Tokens,
) -> Result<Option<Tokens>, Problem> {
    let ends_soon = held
        .expires_at
        .is_some_and(|at| at < OffsetDateTime::now_utc() + RENEW_BEFORE);
    let Some(refresh) = held.refresh.as_deref().filter(|_| ends_soon) else {
        return Ok(None);
    };
    let mut renewed = tokens(
        http,
        keys,
        &[("grant_type", "refresh_token"), ("refresh_token", refresh)],
    )
    .await?;
    if renewed.refresh.is_none() {
        renewed.refresh.clone_from(&held.refresh);
    }
    Ok(Some(renewed))
}

/// The Pages the member who came back with `code` may post for.
pub(super) async fn accounts(
    http: &OutboundHttp,
    keys: &AppKeys,
    redirect: &str,
    code: &str,
) -> Result<Vec<Found>, Problem> {
    let tokens = tokens(
        http,
        keys,
        &[
            ("grant_type", "authorization_code"),
            ("code", code),
            ("redirect_uri", redirect),
        ],
    )
    .await?;
    let roles = HttpRequest::empty(
        "GET",
        format!("{API}/organizationAcls?q=roleAssignee&state=APPROVED&count=100&start=0"),
    );
    let roles = read(http, roles, &tokens.access).await?;
    let mut found = Vec::new();
    for id in pages(&roles) {
        let request = HttpRequest::empty("GET", format!("{API}/organizations/{id}"));
        let page = read(http, request, &tokens.access).await?;
        let vanity = text(&page, "vanityName");
        found.push(Found {
            platform: SocialPlatform::Linkedin,
            name: text(&page, "localizedName").unwrap_or_else(|| id.clone()),
            profile_url: Some(format!(
                "https://www.linkedin.com/company/{}/",
                vanity.as_deref().unwrap_or(&id)
            )),
            username: vanity,
            avatar_url: None,
            id,
            tokens: tokens.clone(),
        });
    }
    Ok(found)
}

/// The ids of the Pages in a list of roles, each once.
fn pages(roles: &Value) -> Vec<String> {
    let mut ids: Vec<String> = Vec::new();
    for role in roles["elements"].as_array().into_iter().flatten() {
        let may_post = role["role"].as_str().is_some_and(|r| ROLES.contains(&r));
        let id = text(role, "organization")
            .or_else(|| text(role, "organizationTarget"))
            .and_then(|urn| urn.strip_prefix(ORGANIZATION).map(str::to_owned));
        if let Some(id) = id
            && may_post
            && id.bytes().all(|b| b.is_ascii_digit())
            && !ids.contains(&id)
        {
            ids.push(id);
        }
    }
    ids
}

/// The text in `LinkedIn`'s "little" format: its reserved characters escaped,
/// a hashtag (`#word`) left as one.
fn little(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        let hashtag = c == '#' && chars.peek().is_some_and(|next| next.is_alphanumeric());
        if !hashtag && r"|{}@[]()<>#\*_~".contains(c) {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// A post on a Page.
pub(super) async fn publish(
    http: &OutboundHttp,
    media_http: &OutboundHttp,
    page: &str,
    token: &str,
    post_out: &Outgoing,
) -> Result<Posted, Problem> {
    if post_out.pictures.len() > 20 {
        return Err(Problem::Unfit("too_many_images"));
    }
    let author = format!("{ORGANIZATION}{page}");
    let mut images = Vec::new();
    for picture in &post_out.pictures {
        let id = upload(http, media_http, &author, token, picture).await?;
        images.push(json!({ "id": id, "altText": picture.alt.as_deref().unwrap_or_default() }));
    }
    let mut body = json!({
        "author": author,
        "commentary": little(&post_out.text),
        "visibility": "PUBLIC",
        "distribution": {
            "feedDistribution": "MAIN_FEED",
            "targetEntities": [],
            "thirdPartyDistributionChannels": [],
        },
        "lifecycleState": "PUBLISHED",
        "isReshareDisabledByAuthor": false,
    });
    if images.len() == 1 {
        body["content"] = json!({ "media": images.remove(0) });
    } else if !images.is_empty() {
        body["content"] = json!({ "multiImage": { "images": images } });
    }
    let request = HttpRequest::json("POST", format!("{API}/posts"), &body);
    let response = call(http, request, token).await?;
    // Accepted, so it is out, also when its id can't be read.
    let id = response
        .header("x-restli-id")
        .unwrap_or_default()
        .to_owned();
    Ok(Posted {
        url: (!id.is_empty()).then(|| format!("https://www.linkedin.com/feed/update/{id}/")),
        id,
    })
}

/// Hands a picture to `LinkedIn`: the id a post names it by.
async fn upload(
    http: &OutboundHttp,
    media_http: &OutboundHttp,
    owner: &str,
    token: &str,
    picture: &Picture,
) -> Result<String, Problem> {
    let bytes = fetch(media_http, &picture.url).await?;
    let start = HttpRequest::json(
        "POST",
        format!("{API}/images?action=initializeUpload"),
        &json!({ "initializeUploadRequest": { "owner": owner } }),
    );
    let started = read(http, start, token).await?;
    let (Some(target), Some(id)) = (
        text(&started["value"], "uploadUrl"),
        text(&started["value"], "image"),
    ) else {
        return Err(Problem::Unreachable);
    };
    let request = HttpRequest {
        method: "PUT".to_owned(),
        url: target,
        headers: vec![("content-type".to_owned(), picture.mime.clone())],
        body: Some(bytes),
    };
    call(http, request, token).await?;
    Ok(id)
}

/// Reads a picture, up to [`PICTURE_LIMIT`].
async fn fetch(media_http: &OutboundHttp, url: &str) -> Result<Vec<u8>, Problem> {
    let unread = Problem::Unfit("image_unreadable");
    let mut response = media_http
        .send_streaming(HttpRequest::empty("GET", url))
        .await
        .map_err(|_| unread.clone())?;
    if response.status != 200 {
        return Err(unread);
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .body
        .next_chunk()
        .await
        .map_err(|_| unread.clone())?
    {
        if bytes.len() + chunk.len() > PICTURE_LIMIT {
            return Err(Problem::Unfit("image_too_large"));
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reserved_characters_are_escaped_and_hashtags_kept() {
        assert_eq!(
            little("New (beta) #launch @ 50% # 1_000 ~"),
            r"New \(beta\) #launch \@ 50% \# 1\_000 \~"
        );
    }

    #[test]
    fn only_pages_the_member_may_post_for() {
        let roles = json!({ "elements": [
            { "role": "ADMINISTRATOR", "organization": "urn:li:organization:12" },
            { "role": "CONTENT_ADMINISTRATOR", "organizationTarget": "urn:li:organization:12" },
            { "role": "ANALYST", "organization": "urn:li:organization:13" },
            { "role": "ADMINISTRATOR", "organization": "urn:li:organizationBrand:14" },
        ]});
        assert_eq!(pages(&roles), ["12"]);
    }
}
