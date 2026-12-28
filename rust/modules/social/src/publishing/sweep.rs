//! `weldsuite cron social-publish` (every minute): sends the posts whose time
//! has come, in the workspaces the `social_publish` due index lists.
//!
//! - A post goes out once: a conditional update claims it (`publishing`)
//!   before anything is sent, and each account's result is stored as soon as
//!   it is there, so a retry skips the accounts that have the post.
//! - Only a post a member released goes out
//!   (`weldsuite_core_domain::social_release`), and only to accounts that
//!   were connected before its time: what was planned for an account added by
//!   hand never goes out by surprise.
//! - Nothing is tried again by itself: a network that gave no answer may have
//!   the post. The post is `failed`, and a member decides.

use std::sync::{Arc, Mutex};

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Map, Value, json};
use time::{Duration, OffsetDateTime, PrimitiveDateTime};
use weldsuite_catalogs::entity_events as ev;
use weldsuite_core_domain::social_release;
use weldsuite_db::due_index::{SweepResult, run_sweep};
use weldsuite_db::{PgPool, Workspaces, decrypt_field, encrypt_field, orm, utc_now, utc_timestamp};
use weldsuite_events::{EntityEventPublisher, EventContext, iso_timestamp, publish_entity_event};
use weldsuite_schema::tenant::enums::{
    SocialAccountStatus, SocialMediaType, SocialPlatform, SocialPostStatus,
};
use weldsuite_schema::tenant::{social_accounts, social_media, social_posts};

use super::connect::connected_at;
use super::{
    App, DUE_KIND, Outgoing, Picture, Posted, Problem, Publishing, Tokens, linkedin, meta,
};

/// A post this late is not sent any more: its moment has passed.
const TOO_LATE: Duration = Duration::hours(1);
/// A claim this old belongs to a run that died.
const STUCK: Duration = Duration::minutes(20);
const RETRY_AFTER: Duration = Duration::minutes(2);
const SWEEP_LIMIT: i64 = 200;
/// Due posts read per workspace and run.
const POSTS_LIMIT: u64 = 200;

/// One tick: the sweep, and how many posts went out or failed.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct PublishTick {
    pub sweep: SweepResult,
    pub published: usize,
    pub failed: usize,
}

/// One tick over the due workspaces.
pub async fn run_publish(
    publishing: &Arc<Publishing>,
    workspaces: &Arc<Workspaces>,
    events: &EntityEventPublisher,
    now: OffsetDateTime,
) -> PublishTick {
    let counts = Mutex::new((0, 0));
    let sweep = run_sweep(
        &publishing.master,
        DUE_KIND,
        now,
        SWEEP_LIMIT,
        Some(RETRY_AFTER),
        |workspace, now| {
            let counts = &counts;
            async move {
                let tenant = workspaces
                    .tenant(&workspace)
                    .await
                    .map_err(|error| error.to_string())?;
                let ctx = EventContext::from_ids(
                    &tenant.workspace_id,
                    tenant.clerk_org_id.as_deref(),
                    "system",
                );
                let run = Run {
                    publishing,
                    db: &tenant.db,
                    events,
                    ctx: &ctx,
                };
                let (next, published, failed) = run
                    .workspace(now)
                    .await
                    .map_err(|error| error.to_string())?;
                if let Ok(mut counts) = counts.lock() {
                    counts.0 += published;
                    counts.1 += failed;
                }
                Ok::<_, String>(next)
            }
        },
    )
    .await;
    let (published, failed) = counts.into_inner().unwrap_or_default();
    PublishTick {
        sweep,
        published,
        failed,
    }
}

/// One workspace's run.
pub(super) struct Run<'a> {
    pub(super) publishing: &'a Publishing,
    pub(super) db: &'a PgPool,
    pub(super) events: &'a EntityEventPublisher,
    pub(super) ctx: &'a EventContext,
}

/// An account a member connected, and since when.
struct Connected {
    row: social_accounts::Model,
    since: PrimitiveDateTime,
}

type Results = Vec<Value>;

impl Run<'_> {
    /// Sends what is due: when to look again, and how many posts went out and
    /// failed.
    pub(super) async fn workspace(
        &self,
        now: OffsetDateTime,
    ) -> Result<(Option<OffsetDateTime>, usize, usize), DbErr> {
        let accounts = self.accounts().await?;
        self.release_stuck(now).await?;
        if accounts.is_empty() {
            return Ok((self.claims_end().await?, 0, 0));
        }
        let (mut published, mut failed) = (0, 0);
        for id in self.due(&accounts, now).await? {
            let Some(post) = self.claim(&id, now).await? else {
                continue;
            };
            if self.publish(&post, &accounts, now).await? {
                published += 1;
            } else {
                failed += 1;
            }
        }
        // One read takes at most `POSTS_LIMIT` posts: the next tick looks for more.
        let more = (published + failed > 0).then_some(now);
        let next = [
            more,
            self.next_planned(now).await?,
            self.claims_end().await?,
        ];
        Ok((next.into_iter().flatten().min(), published, failed))
    }

    /// When the next planned post is due. Whatever releases a post marks the
    /// workspace itself, so without one nothing is looked at.
    async fn next_planned(&self, now: OffsetDateTime) -> Result<Option<OffsetDateTime>, DbErr> {
        use social_posts::Column as P;
        let at: Option<PrimitiveDateTime> = social_posts::Entity::find()
            .select_only()
            .column(P::ScheduledAt)
            .filter(P::Status.eq(SocialPostStatus::Scheduled))
            .filter(P::DeletedAt.is_null())
            .filter(P::ScheduledAt.gt(utc_timestamp(now)))
            .order_by_asc(P::ScheduledAt)
            .into_tuple()
            .one(&orm(self.db))
            .await?;
        Ok(at.map(PrimitiveDateTime::assume_utc))
    }

    /// When the oldest claim that is still open counts as stuck.
    async fn claims_end(&self) -> Result<Option<OffsetDateTime>, DbErr> {
        use social_posts::Column as P;
        let at: Option<PrimitiveDateTime> = social_posts::Entity::find()
            .select_only()
            .column(P::LastPublishAttemptAt)
            .filter(P::Status.eq(SocialPostStatus::Publishing))
            .filter(P::DeletedAt.is_null())
            .filter(P::LastPublishAttemptAt.is_not_null())
            .order_by_asc(P::LastPublishAttemptAt)
            .into_tuple()
            .one(&orm(self.db))
            .await?;
        Ok(at.map(|at| at.assume_utc() + STUCK))
    }

    async fn accounts(&self) -> Result<Vec<Connected>, DbErr> {
        let rows = social_accounts::Entity::find()
            .filter(social_accounts::Column::DeletedAt.is_null())
            .filter(social_accounts::Column::AccessToken.is_not_null())
            .all(&orm(self.db))
            .await?;
        Ok(rows
            .into_iter()
            .filter_map(|row| {
                let since = utc_timestamp(connected_at(row.metadata.as_ref())?);
                Some(Connected { row, since })
            })
            .collect())
    }

    /// Posts of a run that died: nobody knows whether they went out.
    async fn release_stuck(&self, now: OffsetDateTime) -> Result<(), DbErr> {
        use social_posts::Column as P;
        social_posts::Entity::update_many()
            .col_expr(
                P::Status,
                P::Status.save_as(Expr::val(SocialPostStatus::Failed)),
            )
            .col_expr(P::LastPublishError, Expr::val("interrupted"))
            .col_expr(P::UpdatedAt, Expr::val(utc_now()))
            .filter(P::Status.eq(SocialPostStatus::Publishing))
            .filter(P::DeletedAt.is_null())
            .filter(P::LastPublishAttemptAt.lt(utc_timestamp(now - STUCK)))
            .exec(&orm(self.db))
            .await?;
        Ok(())
    }

    /// The planned posts whose time has come and that have an account that was
    /// connected by then, oldest first.
    async fn due(&self, accounts: &[Connected], now: OffsetDateTime) -> Result<Vec<String>, DbErr> {
        use social_posts::Column as P;
        let Some(first) = accounts.iter().map(|account| account.since).min() else {
            return Ok(Vec::new());
        };
        let rows: Vec<(String, Value, PrimitiveDateTime)> = social_posts::Entity::find()
            .select_only()
            .columns([P::Id, P::TargetAccountIds, P::ScheduledAt])
            .filter(P::Status.eq(SocialPostStatus::Scheduled))
            .filter(P::DeletedAt.is_null())
            .filter(P::ScheduledAt.lte(utc_timestamp(now)))
            .filter(P::ScheduledAt.gte(first))
            .order_by_desc(P::ScheduledAt)
            .limit(POSTS_LIMIT)
            .into_tuple()
            .all(&orm(self.db))
            .await?;
        Ok(rows
            .into_iter()
            .rev()
            .filter(|(_, targets, at)| !targets_of(accounts, targets, *at).is_empty())
            .map(|(id, ..)| id)
            .collect())
    }

    /// Takes the post, unless someone else did or moved it meanwhile.
    async fn claim(
        &self,
        id: &str,
        now: OffsetDateTime,
    ) -> Result<Option<social_posts::Model>, DbErr> {
        use sea_orm::ExprTrait as _;
        use social_posts::Column as P;
        let at = utc_now();
        let rows = social_posts::Entity::update_many()
            .col_expr(
                P::Status,
                P::Status.save_as(Expr::val(SocialPostStatus::Publishing)),
            )
            .col_expr(
                P::PublishAttempts,
                Expr::col(P::PublishAttempts).if_null(0).add(1),
            )
            .col_expr(P::LastPublishAttemptAt, Expr::val(at))
            .col_expr(P::UpdatedAt, Expr::val(at))
            .filter(P::Id.eq(id))
            .filter(P::Status.eq(SocialPostStatus::Scheduled))
            .filter(P::DeletedAt.is_null())
            .filter(P::ScheduledAt.lte(utc_timestamp(now)))
            .exec_with_returning(&orm(self.db))
            .await?;
        Ok(rows.into_iter().next())
    }

    /// Sends a claimed post to its accounts: whether all of them have it.
    async fn publish(
        &self,
        post: &social_posts::Model,
        accounts: &[Connected],
        now: OffsetDateTime,
    ) -> Result<bool, DbErr> {
        let planned = post.scheduled_at.unwrap_or_else(|| utc_timestamp(now));
        if !social_release::is_released(post.metadata.as_ref()) {
            return self.fail(post, "needs_release").await;
        }
        if planned < utc_timestamp(now - TOO_LATE) {
            return self.fail(post, "too_late").await;
        }
        let pictures = self.pictures(post).await?;
        let mut results: Results = post
            .platform_content
            .as_ref()
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let mut first_error = None;
        for account in targets_of(accounts, &post.target_account_ids, planned) {
            let own = result_of(&results, &account.row.id);
            if own.is_some_and(|own| own["status"] == "published") {
                continue;
            }
            let words = own
                .and_then(|own| own["content"].as_str())
                .filter(|own| !own.trim().is_empty())
                .unwrap_or(&post.content)
                .to_owned();
            let sent = match &pictures {
                Ok(pictures) => {
                    let outgoing = Outgoing {
                        text: words,
                        pictures: pictures.clone(),
                    };
                    self.send(&account.row, &outgoing).await
                }
                Err(problem) => Err(problem.clone()),
            };
            if let Err(problem) = &sent {
                self.account_failed(&account.row, problem).await?;
                first_error.get_or_insert_with(|| problem.code());
            }
            record(&mut results, &account.row, &sent);
            self.keep(post, &results).await?;
        }
        if let Some(error) = first_error {
            return self.fail(post, &error).await;
        }
        self.settle(post, SocialPostStatus::Published, None).await?;
        Ok(true)
    }

    /// The pictures of the post, in its order.
    async fn pictures(
        &self,
        post: &social_posts::Model,
    ) -> Result<Result<Vec<Picture>, Problem>, DbErr> {
        let ids: Vec<&str> = post
            .media_ids
            .as_ref()
            .and_then(Value::as_array)
            .map(|ids| ids.iter().filter_map(Value::as_str).collect())
            .unwrap_or_default();
        if ids.is_empty() {
            return Ok(Ok(Vec::new()));
        }
        let rows = social_media::Entity::find()
            .filter(social_media::Column::Id.is_in(ids.iter().copied()))
            .filter(social_media::Column::DeletedAt.is_null())
            .all(&orm(self.db))
            .await?;
        Ok(ids
            .into_iter()
            .map(|id| {
                let media = rows
                    .iter()
                    .find(|row| row.id == id)
                    .ok_or(Problem::Unfit("image_unreadable"))?;
                if media.media_type == SocialMediaType::Video {
                    return Err(Problem::Unfit("video_unsupported"));
                }
                let url = media
                    .url
                    .clone()
                    .filter(|url| url.starts_with("https://"))
                    .ok_or(Problem::Unfit("image_unreadable"))?;
                Ok(Picture {
                    url,
                    mime: media.mime_type.to_ascii_lowercase(),
                    alt: media.alt_text.clone().filter(|alt| !alt.is_empty()),
                })
            })
            .collect())
    }

    async fn send(
        &self,
        account: &social_accounts::Model,
        outgoing: &Outgoing,
    ) -> Result<Posted, Problem> {
        let app = App::of(account.platform).ok_or(Problem::Reconnect)?;
        let keys = self.publishing.keys(app).ok_or(Problem::Reconnect)?;
        if account.status != SocialAccountStatus::Active {
            return Err(Problem::Reconnect);
        }
        if !weldsuite_outside_eu::allowed(self.db, app.service(), "social-publish").await {
            return Err(Problem::Unfit("service_off"));
        }
        if outgoing.text.trim().is_empty() && outgoing.pictures.is_empty() {
            return Err(Problem::Unfit("empty"));
        }
        let mut tokens = self.tokens(account)?;
        let http = &self.publishing.http;
        if app == App::LinkedIn
            && let Some(renewed) = linkedin::renew(http, keys, &tokens).await?
        {
            // The post can still go out with the new token when keeping it fails.
            if let Err(error) = self.keep_tokens(account, &renewed).await {
                tracing::error!(%error, "[social] renewed tokens were not stored");
            }
            tokens = renewed;
        }
        let (id, token) = (account.platform_account_id.as_str(), tokens.access.as_str());
        match account.platform {
            SocialPlatform::Facebook => meta::publish_page(http, id, token, outgoing).await,
            SocialPlatform::Instagram => meta::publish_instagram(http, id, token, outgoing).await,
            SocialPlatform::Linkedin => {
                linkedin::publish(http, &self.publishing.media_http, id, token, outgoing).await
            }
            SocialPlatform::Twitter | SocialPlatform::Tiktok => Err(Problem::Reconnect),
        }
    }

    fn tokens(&self, account: &social_accounts::Model) -> Result<Tokens, Problem> {
        let open = |sealed: &str| {
            decrypt_field(sealed, &self.publishing.keyring).map_err(|_| Problem::Reconnect)
        };
        Ok(Tokens {
            access: open(account.access_token.as_deref().ok_or(Problem::Reconnect)?)?,
            refresh: account.refresh_token.as_deref().map(open).transpose()?,
            expires_at: account.token_expires_at.map(PrimitiveDateTime::assume_utc),
        })
    }

    async fn keep_tokens(
        &self,
        account: &social_accounts::Model,
        tokens: &Tokens,
    ) -> Result<(), String> {
        use social_accounts::Column as A;
        let seal = |token: &str| {
            encrypt_field(token, &self.publishing.keyring).map_err(|error| format!("{error:?}"))
        };
        social_accounts::Entity::update_many()
            .col_expr(A::AccessToken, Expr::val(seal(&tokens.access)?))
            .col_expr(
                A::RefreshToken,
                Expr::val(tokens.refresh.as_deref().map(seal).transpose()?),
            )
            .col_expr(
                A::TokenExpiresAt,
                Expr::val(tokens.expires_at.map(utc_timestamp)),
            )
            .filter(A::Id.eq(account.id.as_str()))
            .exec(&orm(self.db))
            .await
            .map(|_| ())
            .map_err(|error| error.to_string())
    }

    /// An account whose token no longer works asks to be connected again.
    async fn account_failed(
        &self,
        account: &social_accounts::Model,
        problem: &Problem,
    ) -> Result<(), DbErr> {
        use social_accounts::Column as A;
        if *problem != Problem::Reconnect {
            return Ok(());
        }
        social_accounts::Entity::update_many()
            .col_expr(
                A::Status,
                A::Status.save_as(Expr::val(SocialAccountStatus::PendingReauth)),
            )
            .col_expr(A::LastError, Expr::val(problem.code()))
            .col_expr(A::UpdatedAt, Expr::val(utc_now()))
            .filter(A::Id.eq(account.id.as_str()))
            .exec(&orm(self.db))
            .await?;
        Ok(())
    }

    async fn keep(&self, post: &social_posts::Model, results: &Results) -> Result<(), DbErr> {
        social_posts::Entity::update_many()
            .col_expr(
                social_posts::Column::PlatformContent,
                Expr::val(json!(results)),
            )
            .filter(social_posts::Column::Id.eq(post.id.as_str()))
            .exec(&orm(self.db))
            .await?;
        Ok(())
    }

    async fn fail(&self, post: &social_posts::Model, error: &str) -> Result<bool, DbErr> {
        self.settle(post, SocialPostStatus::Failed, Some(error))
            .await?;
        Ok(false)
    }

    async fn settle(
        &self,
        post: &social_posts::Model,
        status: SocialPostStatus,
        error: Option<&str>,
    ) -> Result<(), DbErr> {
        use social_posts::Column as P;
        let now = utc_now();
        let mut update = social_posts::Entity::update_many()
            .col_expr(P::Status, P::Status.save_as(Expr::val(status)))
            .col_expr(P::LastPublishError, Expr::val(error.map(str::to_owned)))
            .col_expr(P::UpdatedAt, Expr::val(now));
        if status == SocialPostStatus::Published {
            update = update.col_expr(P::PublishedAt, Expr::val(now));
        }
        update
            .filter(P::Id.eq(post.id.as_str()))
            .exec(&orm(self.db))
            .await?;
        publish_entity_event(
            self.events,
            self.ctx,
            ev::SOCIAL_POST_UPDATED,
            &post.id,
            &json!({ "id": post.id, "title": post.title, "status": status }),
        );
        Ok(())
    }
}

/// The accounts of the post that were connected by its time.
fn targets_of<'a>(
    accounts: &'a [Connected],
    targets: &Value,
    at: PrimitiveDateTime,
) -> Vec<&'a Connected> {
    targets
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter_map(|id| {
            accounts
                .iter()
                .find(|account| account.row.id == id && account.since <= at)
        })
        .collect()
}

fn result_of<'a>(results: &'a Results, account: &str) -> Option<&'a Value> {
    results.iter().find(|own| own["accountId"] == account)
}

/// Writes how it went for one account, keeping the text it has of its own.
fn record(results: &mut Results, account: &social_accounts::Model, sent: &Result<Posted, Problem>) {
    let mut own = Map::new();
    own.insert("platform".to_owned(), json!(account.platform));
    own.insert("accountId".to_owned(), json!(account.id));
    if let Some(words) = result_of(results, &account.id).and_then(|own| own.get("content")) {
        own.insert("content".to_owned(), words.clone());
    }
    match sent {
        Ok(posted) => {
            own.insert("status".to_owned(), json!("published"));
            own.insert("platformPostId".to_owned(), json!(posted.id));
            if let Some(url) = &posted.url {
                own.insert("publishedUrl".to_owned(), json!(url));
            }
            let at = iso_timestamp(OffsetDateTime::now_utc());
            own.insert("publishedAt".to_owned(), json!(at));
        }
        Err(problem) => {
            own.insert("status".to_owned(), json!("failed"));
            own.insert("error".to_owned(), json!(problem.code()));
        }
    }
    let own = Value::Object(own);
    match results
        .iter_mut()
        .find(|old| old["accountId"] == account.id.as_str())
    {
        Some(old) => *old = own,
        None => results.push(own),
    }
}
