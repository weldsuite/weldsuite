//! Meta's Graph API: Facebook Pages, and the Instagram professional accounts
//! linked to them. A member grants their Pages; each comes with a token of its
//! own that doesn't expire, and its Instagram account is published to with it.

use serde_json::Value;
use weldsuite_ports::{HttpRequest, HttpResponse, OutboundHttp};
use weldsuite_schema::tenant::enums::SocialPlatform;

use super::{
    AppKeys, Found, Outgoing, Picture, Posted, Problem, Tokens, authorize_url, form, form_request,
    send, text,
};

const GRAPH: &str = "https://graph.facebook.com/v26.0";
const DIALOG: &str = "https://www.facebook.com/v26.0/dialog/oauth";
const SCOPES: &str = "pages_show_list,pages_read_engagement,pages_manage_posts,instagram_basic,instagram_content_publish";
/// "Invalid OAuth access token": expired, or the member took it back.
const INVALID_TOKEN: i64 = 190;
/// How often a prepared Instagram post is looked at, two seconds apart.
const CHECKS: usize = 30;
const CHECK_EVERY: std::time::Duration = std::time::Duration::from_secs(2);
/// Pages of Pages, a hundred each.
const LIST_PAGES: usize = 10;

pub(super) fn authorize(keys: &AppKeys, redirect: &str, state: &str) -> String {
    authorize_url(DIALOG, keys, redirect, state, SCOPES)
}

fn answer(response: &HttpResponse) -> Result<Value, Problem> {
    let body: Value = serde_json::from_slice(&response.body).unwrap_or(Value::Null);
    let error = &body["error"];
    if (200..300).contains(&response.status) && error.is_null() {
        return Ok(body);
    }
    if error["code"].as_i64() == Some(INVALID_TOKEN) {
        return Err(Problem::Reconnect);
    }
    let words = text(error, "error_user_msg")
        .or_else(|| text(error, "message"))
        .unwrap_or_else(|| format!("HTTP {}", response.status));
    Err(Problem::Refused(words))
}

async fn get(
    http: &OutboundHttp,
    path: &str,
    query: &[(&str, &str)],
    token: Option<&str>,
) -> Result<Value, Problem> {
    let mut request = HttpRequest::empty("GET", format!("{GRAPH}/{path}?{}", form(query)));
    if let Some(token) = token {
        request = request.header("authorization", format!("Bearer {token}"));
    }
    answer(&send(http, request).await?)
}

async fn post(
    http: &OutboundHttp,
    path: &str,
    fields: &[(&str, &str)],
    token: &str,
) -> Result<Value, Problem> {
    let request = form_request(format!("{GRAPH}/{path}"), fields)
        .header("authorization", format!("Bearer {token}"));
    answer(&send(http, request).await?)
}

/// The Pages and Instagram accounts of the member who came back with `code`.
pub(super) async fn accounts(
    http: &OutboundHttp,
    keys: &AppKeys,
    redirect: &str,
    code: &str,
) -> Result<Vec<Found>, Problem> {
    let app = [
        ("client_id", keys.id.as_str()),
        ("client_secret", keys.secret.as_str()),
    ];
    let token = |body: &Value| {
        text(body, "access_token").ok_or_else(|| Problem::Refused("no access token".to_owned()))
    };
    let short = get(
        http,
        "oauth/access_token",
        &[app[0], app[1], ("redirect_uri", redirect), ("code", code)],
        None,
    )
    .await?;
    let short = token(&short)?;
    // The Pages of a long-lived token have tokens that don't expire.
    let long = get(
        http,
        "oauth/access_token",
        &[
            app[0],
            app[1],
            ("grant_type", "fb_exchange_token"),
            ("fb_exchange_token", &short),
        ],
        None,
    )
    .await?;
    let long = token(&long)?;

    let mut found = Vec::new();
    let mut after = String::new();
    for _ in 0..LIST_PAGES {
        let mut query = vec![
            (
                "fields",
                "id,name,username,link,access_token,tasks,picture{url},\
                 instagram_business_account{id,username,name,profile_picture_url}",
            ),
            ("limit", "100"),
        ];
        if !after.is_empty() {
            query.push(("after", &after));
        }
        let list = get(http, "me/accounts", &query, Some(&long)).await?;
        for page in list["data"].as_array().into_iter().flatten() {
            found.extend(accounts_of(page));
        }
        let next = list.pointer("/paging/next").is_some();
        match list
            .pointer("/paging/cursors/after")
            .and_then(Value::as_str)
        {
            Some(cursor) if next => cursor.clone_into(&mut after),
            _ => break,
        }
    }
    Ok(found)
}

/// A Page the member may post to, and the Instagram account linked to it.
fn accounts_of(page: &Value) -> Vec<Found> {
    let may_post = page["tasks"]
        .as_array()
        .is_none_or(|tasks| tasks.iter().any(|task| task == "CREATE_CONTENT"));
    let (Some(id), Some(token)) = (text(page, "id"), text(page, "access_token")) else {
        return Vec::new();
    };
    if !may_post {
        return Vec::new();
    }
    let tokens = Tokens {
        access: token,
        refresh: None,
        expires_at: None,
    };
    let mut found = vec![Found {
        platform: SocialPlatform::Facebook,
        name: text(page, "name").unwrap_or_else(|| id.clone()),
        username: text(page, "username"),
        profile_url: text(page, "link"),
        avatar_url: page
            .pointer("/picture/data/url")
            .and_then(Value::as_str)
            .map(str::to_owned),
        id,
        tokens: tokens.clone(),
    }];
    let instagram = &page["instagram_business_account"];
    if let Some(id) = text(instagram, "id") {
        let username = text(instagram, "username");
        found.push(Found {
            platform: SocialPlatform::Instagram,
            name: text(instagram, "name")
                .or_else(|| username.clone())
                .unwrap_or_else(|| id.clone()),
            profile_url: username
                .as_ref()
                .map(|name| format!("https://www.instagram.com/{name}/")),
            username,
            avatar_url: text(instagram, "profile_picture_url"),
            id,
            tokens,
        });
    }
    found
}

fn id_of(body: &Value) -> Result<String, Problem> {
    text(body, "id").ok_or(Problem::Unreachable)
}

/// A post on a Page.
pub(super) async fn publish_page(
    http: &OutboundHttp,
    page: &str,
    token: &str,
    post_out: &Outgoing,
) -> Result<Posted, Problem> {
    let message = post_out.text.as_str();
    let id = match post_out.pictures.as_slice() {
        [] => {
            let body = post(
                http,
                &format!("{page}/feed"),
                &[("message", message)],
                token,
            )
            .await?;
            id_of(&body)?
        }
        [picture] => {
            let mut fields = vec![("url", picture.url.as_str()), ("caption", message)];
            if let Some(alt) = &picture.alt {
                fields.push(("alt_text_custom", alt));
            }
            let body = post(http, &format!("{page}/photos"), &fields, token).await?;
            text(&body, "post_id").map_or_else(|| id_of(&body), Ok)?
        }
        pictures => {
            let mut attached = Vec::new();
            for picture in pictures {
                attached.push(hidden_photo(http, page, token, picture).await?);
            }
            let named: Vec<(String, String)> = attached
                .iter()
                .enumerate()
                .map(|(index, id)| {
                    (
                        format!("attached_media[{index}]"),
                        serde_json::json!({ "media_fbid": id }).to_string(),
                    )
                })
                .collect();
            let mut fields = vec![("message", message)];
            fields.extend(named.iter().map(|(k, v)| (k.as_str(), v.as_str())));
            let body = post(http, &format!("{page}/feed"), &fields, token).await?;
            id_of(&body)?
        }
    };
    Ok(Posted {
        url: Some(format!("https://www.facebook.com/{id}")),
        id,
    })
}

/// A photo that only shows in the post it is attached to.
async fn hidden_photo(
    http: &OutboundHttp,
    page: &str,
    token: &str,
    picture: &Picture,
) -> Result<String, Problem> {
    let mut fields = vec![("url", picture.url.as_str()), ("published", "false")];
    if let Some(alt) = &picture.alt {
        fields.push(("alt_text_custom", alt));
    }
    id_of(&post(http, &format!("{page}/photos"), &fields, token).await?)
}

/// Whether Instagram takes the post: one to ten JPEG pictures.
fn fits_instagram(post_out: &Outgoing) -> Result<(), Problem> {
    if post_out.pictures.is_empty() {
        return Err(Problem::Unfit("image_required"));
    }
    if post_out.pictures.len() > 10 {
        return Err(Problem::Unfit("too_many_images"));
    }
    if post_out.pictures.iter().any(|p| p.mime != "image/jpeg") {
        return Err(Problem::Unfit("jpeg_only"));
    }
    Ok(())
}

/// A post on an Instagram account: prepared, then published.
pub(super) async fn publish_instagram(
    http: &OutboundHttp,
    account: &str,
    token: &str,
    post_out: &Outgoing,
) -> Result<Posted, Problem> {
    fits_instagram(post_out)?;
    let media = format!("{account}/media");
    let caption = ("caption", post_out.text.as_str());
    let prepared = if let [picture] = post_out.pictures.as_slice() {
        let mut fields = vec![("image_url", picture.url.as_str()), caption];
        if let Some(alt) = &picture.alt {
            fields.push(("alt_text", alt));
        }
        id_of(&post(http, &media, &fields, token).await?)?
    } else {
        let mut children = Vec::new();
        for picture in &post_out.pictures {
            let mut fields = vec![
                ("image_url", picture.url.as_str()),
                ("is_carousel_item", "true"),
            ];
            if let Some(alt) = &picture.alt {
                fields.push(("alt_text", alt));
            }
            let child = id_of(&post(http, &media, &fields, token).await?)?;
            ready(http, &child, token).await?;
            children.push(child);
        }
        let children = children.join(",");
        let fields = [
            ("media_type", "CAROUSEL"),
            ("children", children.as_str()),
            caption,
        ];
        id_of(&post(http, &media, &fields, token).await?)?
    };
    ready(http, &prepared, token).await?;
    let published = post(
        http,
        &format!("{account}/media_publish"),
        &[("creation_id", &prepared)],
        token,
    )
    .await?;
    let id = id_of(&published)?;
    // It is out: a link that can't be read is no failure.
    let url = get(http, &id, &[("fields", "permalink")], Some(token))
        .await
        .ok()
        .and_then(|body| text(&body, "permalink"));
    Ok(Posted { id, url })
}

/// Waits until Instagram has fetched the picture.
async fn ready(http: &OutboundHttp, prepared: &str, token: &str) -> Result<(), Problem> {
    for _ in 0..CHECKS {
        let body = get(http, prepared, &[("fields", "status_code")], Some(token)).await?;
        match body["status_code"].as_str() {
            Some("FINISHED") => return Ok(()),
            Some("ERROR" | "EXPIRED") => return Err(Problem::Unfit("image_refused")),
            _ => tokio::time::sleep(CHECK_EVERY).await,
        }
    }
    Err(Problem::Unfit("image_refused"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_page_brings_its_instagram_account() {
        let found = accounts_of(&json!({
            "id": "1", "name": "Shop", "access_token": "t", "tasks": ["CREATE_CONTENT"],
            "instagram_business_account": { "id": "2", "username": "shop" },
        }));
        let platforms: Vec<_> = found.iter().map(|f| (f.platform, f.id.as_str())).collect();
        assert_eq!(
            platforms,
            [
                (SocialPlatform::Facebook, "1"),
                (SocialPlatform::Instagram, "2")
            ]
        );
        assert_eq!(found[1].name, "shop");
    }

    #[test]
    fn a_page_the_member_cannot_post_to_is_left_out() {
        let page = json!({ "id": "1", "access_token": "t", "tasks": ["ANALYZE"] });
        assert!(accounts_of(&page).is_empty());
    }

    #[test]
    fn a_taken_back_token_asks_to_connect_again() {
        let body = json!({ "error": { "code": 190, "message": "Session expired" } });
        let response = HttpResponse::new(400, body.to_string().into_bytes());
        assert_eq!(answer(&response), Err(Problem::Reconnect));
        let body = json!({ "error": { "code": 1, "message": "m", "error_user_msg": "Too long" } });
        let response = HttpResponse::new(400, body.to_string().into_bytes());
        assert_eq!(
            answer(&response),
            Err(Problem::Refused("Too long".to_owned()))
        );
    }
}
