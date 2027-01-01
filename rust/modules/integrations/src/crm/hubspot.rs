//! `HubSpot` into `WeldCRM`: its companies, contacts and deals, one way.
//!
//! A sync ([`super::job`]) lists every record, a webhook ([`webhook`]) names
//! the ones that changed; both end in [`Import::write`]. Records go through
//! the CRM's own services (`weldsuite_crm_domain`), so they get their display
//! name, status, party and events like any other. `integration_entity_mappings`
//! says which record here is which record there, with a checksum of what was
//! written: a record is written again only when `HubSpot` changed it.
//!
//! A record that is already in `WeldCRM` (a contact by e-mail, a company by
//! website) is linked rather than added twice, and only its empty fields are
//! filled. A field that is empty at `HubSpot` never clears one here, and a
//! record deleted there stays here.

mod map;
pub(super) mod webhook;

use std::collections::HashMap;
use std::collections::hash_map::Entry;
use std::time::Duration;

use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::{Expr, Func, LikeExpr};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use weldsuite_catalogs::entity_events as names;
use weldsuite_crm_domain::auto_add::{registrable_domain, website_host};
use weldsuite_crm_domain::{DomainError, companies, opportunities, people};
use weldsuite_db::{PgPool, orm};
use weldsuite_events::{EntityEvent, EntityEventPublisher, EventContext};
use weldsuite_kit::generate_id;
use weldsuite_ports::{DynCache, HttpRequest, HttpResponse, OutboundHttp};
use weldsuite_schema::tenant::{
    companies as company_rows, crm_opportunities, crm_pipeline_stages, crm_pipelines,
    integration_entity_mappings as mappings, person_companies,
};

use self::map::{Pipeline, Stage};
use super::adapters::send;
use super::db_message;
use super::engine::{SyncEntityStats, insert_mapping, now_at, touch_mapping};

const API: &str = "https://api.hubapi.com";
/// Where codes and refresh tokens become access tokens.
pub(crate) const TOKEN_URL: &str = "https://api.hubapi.com/oauth/2026-03/token";
/// The most records one batch call takes, and one page lists.
const BATCH: usize = 100;
/// `HubSpot` allows some 100 calls in ten seconds; past that it answers 429.
const TRIES: u32 = 5;
const PAUSE: Duration = Duration::from_secs(2);
/// What comes in, in this order: contacts and deals are linked to companies.
pub(crate) const ENTITY_TYPES: &[&str] = &["customer", "contact", "opportunity"];
/// How often a held [`lock`] is tried again.
const LOCK_RETRY: Duration = Duration::from_millis(250);
/// Longer than one page takes; a writer that died leaves its lock this long.
const LOCK_TTL: Duration = Duration::from_secs(120);

/// One kind of record, by the sync's name for it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum Kind {
    Company,
    Contact,
    Deal,
}

impl Kind {
    pub(crate) fn of(entity_type: &str) -> Option<Self> {
        match entity_type {
            "customer" => Some(Self::Company),
            "contact" => Some(Self::Contact),
            "opportunity" => Some(Self::Deal),
            _ => None,
        }
    }

    /// The sync's entity type, which the mappings are kept under.
    fn entity_type(self) -> &'static str {
        match self {
            Self::Company => "customer",
            Self::Contact => "contact",
            Self::Deal => "opportunity",
        }
    }

    fn internal_type(self) -> &'static str {
        match self {
            Self::Company => "company",
            Self::Contact => "person",
            Self::Deal => "opportunity",
        }
    }

    /// The object's name in `HubSpot`'s addresses.
    fn object(self) -> &'static str {
        match self {
            Self::Company => "companies",
            Self::Contact => "contacts",
            Self::Deal => "deals",
        }
    }

    fn properties(self) -> &'static [&'static str] {
        match self {
            Self::Company => map::COMPANY_PROPERTIES,
            Self::Contact => map::CONTACT_PROPERTIES,
            Self::Deal => map::DEAL_PROPERTIES,
        }
    }
}

/// A record as `HubSpot` gives it.
pub(crate) struct Record {
    id: String,
    properties: Map<String, Value>,
}

/// The connection's record here, and what was written to it.
struct Known {
    mapping_id: String,
    internal_id: String,
    checksum: Option<String>,
}

enum Written {
    Created,
    Updated,
    Unchanged,
}

/// Holds a connection for one writer at a time, until [`unlock`]: a sync and
/// `HubSpot`'s deliveries, which come several at once, would otherwise both
/// add a new record. `false` when it isn't free within `wait`. In the cache
/// and not in the database, as a tenant's pool may be a single connection.
pub(crate) async fn lock(
    cache: Option<&dyn DynCache>,
    connection_id: &str,
    wait: Duration,
) -> Result<bool, String> {
    let Some(cache) = cache else {
        return Ok(true);
    };
    let key = lock_key(connection_id);
    let until = tokio::time::Instant::now() + wait;
    loop {
        // Read first: counting a held lock would extend it.
        let free = cache
            .get_boxed(&key)
            .await
            .map_err(|e| e.to_string())?
            .is_none();
        if free
            && cache
                .increment_boxed(&key, 1, Some(LOCK_TTL))
                .await
                .map_err(|e| e.to_string())?
                == 1
        {
            return Ok(true);
        }
        if tokio::time::Instant::now() >= until {
            return Ok(false);
        }
        tokio::time::sleep(LOCK_RETRY).await;
    }
}

pub(crate) async fn unlock(cache: Option<&dyn DynCache>, connection_id: &str) {
    if let Some(cache) = cache
        && let Err(error) = cache.delete_boxed(&lock_key(connection_id)).await
    {
        // It ends by itself after LOCK_TTL.
        tracing::warn!("[HubSpot] {connection_id} stays locked: {error}");
    }
}

fn lock_key(connection_id: &str) -> String {
    format!("hubspot_lock:{connection_id}")
}

/// One connection's import.
pub(crate) struct Import<'a> {
    pub db: &'a PgPool,
    pub http: Option<&'a OutboundHttp>,
    pub token: &'a str,
    pub connection_id: &'a str,
    /// Who connected `HubSpot`: the owner of the deals that come in.
    pub connected_by: &'a str,
    pub context: &'a EventContext,
    pub events: Option<&'a EntityEventPublisher>,
}

impl Import<'_> {
    async fn call(
        &self,
        method: &str,
        path: &str,
        body: Option<&Value>,
    ) -> Result<HttpResponse, String> {
        let mut tries = 0;
        loop {
            tries += 1;
            let url = format!("{API}{path}");
            let request = match body {
                Some(body) => HttpRequest::json(method, url, body),
                None => HttpRequest::empty(method, url),
            }
            .header("Authorization", format!("Bearer {}", self.token));
            let response = send(self.http, request).await?;
            if response.status == 429 && tries < TRIES {
                tokio::time::sleep(PAUSE).await;
                continue;
            }
            if response.ok() {
                return Ok(response);
            }
            return Err(format!(
                "HubSpot API error {}: {}",
                response.status,
                response.text()
            ));
        }
    }

    async fn json(&self, method: &str, path: &str, body: Option<&Value>) -> Result<Value, String> {
        let response = self.call(method, path, body).await?;
        serde_json::from_slice(&response.body).map_err(|error| error.to_string())
    }

    /// One page of every record of `kind`, and where the next one starts.
    pub(crate) async fn page(
        &self,
        kind: Kind,
        after: Option<&str>,
    ) -> Result<(Vec<Record>, Option<String>), String> {
        let query = {
            let mut query = form_urlencoded::Serializer::new(String::new());
            query
                .append_pair("limit", &BATCH.to_string())
                .append_pair("properties", &kind.properties().join(","));
            if let Some(after) = after {
                query.append_pair("after", after);
            }
            query.finish()
        };
        let path = format!("/crm/v3/objects/{}?{query}", kind.object());
        let page = self.json("GET", &path, None).await?;
        let after = page["paging"]["next"]["after"]
            .as_str()
            .filter(|after| !after.is_empty())
            .map(str::to_owned);
        Ok((records(&page), after))
    }

    /// The records of `kind` with these ids, as far as they exist.
    async fn by_ids(&self, kind: Kind, ids: &[String]) -> Result<Vec<Record>, String> {
        let mut found = Vec::new();
        for ids in ids.chunks(BATCH) {
            let body = json!({
                "properties": kind.properties(),
                "inputs": ids.iter().map(|id| json!({ "id": id })).collect::<Vec<_>>(),
            });
            let path = format!("/crm/v3/objects/{}/batch/read", kind.object());
            found.extend(records(&self.json("POST", &path, Some(&body)).await?));
        }
        Ok(found)
    }

    /// Per record of `from`, the ids of the `to` records it goes with, the
    /// primary one first.
    async fn associated(
        &self,
        from: Kind,
        to: Kind,
        records: &[Record],
    ) -> Result<HashMap<String, Vec<String>>, String> {
        let mut out = HashMap::new();
        for records in records.chunks(BATCH) {
            let inputs: Vec<Value> = records.iter().map(|r| json!({ "id": r.id })).collect();
            let path = format!(
                "/crm/v4/associations/{}/{}/batch/read",
                from.object(),
                to.object()
            );
            let answer = self
                .json("POST", &path, Some(&json!({ "inputs": inputs })))
                .await?;
            out.extend(map::associations(&answer));
        }
        Ok(out)
    }

    /// The connection's records here for these ids.
    async fn known(
        &self,
        external_type: &str,
        ids: &[&str],
    ) -> Result<HashMap<String, Known>, String> {
        let rows: Vec<(String, String, String, Option<String>)> = mappings::Entity::find()
            .select_only()
            .columns([
                mappings::Column::ExternalEntityId,
                mappings::Column::Id,
                mappings::Column::InternalEntityId,
                mappings::Column::SyncChecksum,
            ])
            .filter(mappings::Column::ConnectionId.eq(self.connection_id))
            .filter(mappings::Column::ExternalEntityType.eq(external_type))
            .filter(mappings::Column::ExternalEntityId.is_in(ids.iter().copied()))
            .into_tuple()
            .all(&orm(self.db))
            .await
            .map_err(|e| db_message(&e))?;
        Ok(rows
            .into_iter()
            .map(|(external, mapping_id, internal_id, checksum)| {
                let known = Known {
                    mapping_id,
                    internal_id,
                    checksum,
                };
                (external, known)
            })
            .collect())
    }

    fn publish(&self, name: names::EventName, id: &str, data: &Value) {
        if let Some(events) = self.events {
            events.publish(self.context, EntityEvent::new(name, id, data.clone()));
        }
    }

    /// Writes these records to `WeldCRM`. One that can't be written is
    /// counted and logged, and the rest go on.
    pub(crate) async fn write(
        &self,
        kind: Kind,
        records: &[Record],
    ) -> Result<SyncEntityStats, String> {
        let mut stats = SyncEntityStats::default();
        if records.is_empty() {
            return Ok(stats);
        }
        let ids: Vec<&str> = records.iter().map(|r| r.id.as_str()).collect();
        let known = self.known(kind.entity_type(), &ids).await?;
        let companies = self.links(kind, Kind::Company, records).await?;
        let contacts = self.links(kind, Kind::Contact, records).await?;
        let stages = if kind == Kind::Deal {
            self.stages(records).await?
        } else {
            HashMap::new()
        };
        for record in records {
            stats.processed += 1;
            let links =
                |of: &HashMap<String, Vec<String>>| of.get(&record.id).cloned().unwrap_or_default();
            let known = known.get(&record.id);
            let written = match kind {
                Kind::Company => self.company(record, known).await,
                Kind::Contact => self.contact(record, known, &links(&companies)).await,
                Kind::Deal => {
                    let stage = map::stage_key(&record.properties).and_then(|key| stages.get(&key));
                    self.deal(record, known, &links(&companies), &links(&contacts), stage)
                        .await
                }
            };
            match written {
                Ok(Written::Created) => stats.created += 1,
                Ok(Written::Updated) => stats.updated += 1,
                Ok(Written::Unchanged) => stats.skipped += 1,
                Err(error) => {
                    stats.failed += 1;
                    tracing::error!(
                        "[HubSpot] {} {} of {} was not written: {error}",
                        kind.entity_type(),
                        record.id,
                        self.connection_id
                    );
                }
            }
        }
        Ok(stats)
    }

    /// Per record, the ids here of the `to` records it goes with.
    async fn links(
        &self,
        from: Kind,
        to: Kind,
        records: &[Record],
    ) -> Result<HashMap<String, Vec<String>>, String> {
        if from == Kind::Company || from == to {
            return Ok(HashMap::new());
        }
        let associated = self.associated(from, to, records).await?;
        let ids: Vec<&str> = associated.values().flatten().map(String::as_str).collect();
        let known = self.known(to.entity_type(), &ids).await?;
        Ok(associated
            .into_iter()
            .map(|(id, others)| {
                let here = others
                    .iter()
                    .filter_map(|other| known.get(other).map(|k| k.internal_id.clone()))
                    .collect();
                (id, here)
            })
            .collect())
    }

    /// Remembers that `record` is `internal_id` here, as `sum` wrote it.
    async fn remember(
        &self,
        kind: Kind,
        record: &Record,
        internal_id: &str,
        sum: &str,
    ) -> Result<(), String> {
        insert_mapping(
            self.db,
            self.connection_id,
            kind.entity_type(),
            &record.id,
            kind.internal_type(),
            internal_id,
            Some(sum),
        )
        .await
    }

    async fn company(&self, record: &Record, known: Option<&Known>) -> Result<Written, String> {
        let mut input = map::company(&record.properties);
        let sum = checksum(&input, &[]);
        if let Some(known) = known {
            if known.checksum.as_deref() == Some(&sum) {
                return Ok(Written::Unchanged);
            }
            let id = &known.internal_id;
            let updated = companies::update_company(self.db, id, &input, None, None)
                .await
                .map_err(|e| e.message())?;
            touch_mapping(self.db, &known.mapping_id, &sum).await?;
            // Deleted in WeldCRM: it stays deleted.
            let Some((row, _)) = updated else {
                return Ok(Written::Unchanged);
            };
            self.publish(names::COMPANY_UPDATED, id, &company_event(&row));
            return Ok(Written::Updated);
        }
        if let Some(existing) = self.company_by_website(&input).await? {
            companies::ensure_in_crm(self.db, &existing, Some(self.connected_by))
                .await
                .map_err(|e| e.message())?;
            let row = companies::raw_company(self.db, &existing, None)
                .await
                .map_err(|e| e.message())?
                .unwrap_or_default();
            keep_empty(&mut input, &row);
            self.remember(Kind::Company, record, &existing, &sum)
                .await?;
            if input.is_empty() {
                return Ok(Written::Unchanged);
            }
            let updated = companies::update_company(self.db, &existing, &input, None, None)
                .await
                .map_err(|e| e.message())?;
            let row = updated.map_or(row, |(row, _)| row);
            self.publish(names::COMPANY_UPDATED, &existing, &company_event(&row));
            return Ok(Written::Updated);
        }
        input.entry("name").or_insert_with(|| json!("HubSpot"));
        input.insert("source".to_owned(), json!("hubspot"));
        let row = companies::create_company(self.db, &input, Some(self.connected_by))
            .await
            .map_err(|e| e.message())?;
        let id = row["id"].as_str().unwrap_or_default().to_owned();
        self.remember(Kind::Company, record, &id, &sum).await?;
        self.publish(names::COMPANY_CREATED, &id, &company_event(&row));
        Ok(Written::Created)
    }

    /// The live company with the same website.
    async fn company_by_website(
        &self,
        input: &Map<String, Value>,
    ) -> Result<Option<String>, String> {
        use company_rows::Column;
        let host = website_host(
            input
                .get("website")
                .and_then(Value::as_str)
                .unwrap_or_default(),
        );
        if registrable_domain(&host).is_empty() {
            return Ok(None);
        }
        let pattern = LikeExpr::new(format!("%{}%", host.replace(['%', '_', '\\'], "_")));
        let rows: Vec<(String, Option<String>)> = company_rows::Entity::find()
            .select_only()
            .columns([Column::Id, Column::Website])
            .filter(Column::DeletedAt.is_null())
            .filter(sea_orm::ExprTrait::like(
                Func::lower(Expr::col(Column::Website)),
                pattern,
            ))
            .order_by_asc(Column::CreatedAt)
            .limit(25)
            .into_tuple()
            .all(&orm(self.db))
            .await
            .map_err(|e| db_message(&e))?;
        Ok(rows
            .into_iter()
            .find(|(_, website)| website_host(website.as_deref().unwrap_or_default()) == host)
            .map(|(id, _)| id))
    }

    async fn contact(
        &self,
        record: &Record,
        known: Option<&Known>,
        companies: &[String],
    ) -> Result<Written, String> {
        let mut input = map::contact(&record.properties);
        let sum = checksum(&input, companies);
        if let Some(known) = known {
            if known.checksum.as_deref() == Some(&sum) {
                return Ok(Written::Unchanged);
            }
            let id = &known.internal_id;
            let mut updated = people::update_person(self.db, id, &input, None).await;
            // Another person here has the address: the rest still goes in.
            if matches!(updated, Err(DomainError::DuplicateEmail { .. })) {
                input.remove("email");
                updated = people::update_person(self.db, id, &input, None).await;
            }
            let updated = updated.map_err(|e| e.message())?;
            touch_mapping(self.db, &known.mapping_id, &sum).await?;
            let Some((row, _)) = updated else {
                return Ok(Written::Unchanged);
            };
            self.link(id, companies).await?;
            self.publish(names::PERSON_UPDATED, id, &person_event(&row));
            return Ok(Written::Updated);
        }
        let mut create = input.clone();
        create.insert("source".to_owned(), json!("hubspot"));
        create.insert("inCrm".to_owned(), json!(true));
        create.insert("companyIds".to_owned(), json!(companies));
        create.insert("primaryCompanyId".to_owned(), json!(companies.first()));
        match people::create_person_detailed(self.db, &create).await {
            Ok((row, _)) => {
                let id = row["id"].as_str().unwrap_or_default().to_owned();
                self.remember(Kind::Contact, record, &id, &sum).await?;
                self.publish(names::PERSON_CREATED, &id, &person_event(&row));
                Ok(Written::Created)
            }
            Err(DomainError::DuplicateEmail {
                existing_person_id: id,
                ..
            }) => {
                let mut row = people::get_person(self.db, &id, None)
                    .await
                    .map_err(|e| e.message())?
                    .unwrap_or_default();
                keep_empty(&mut input, &row);
                self.remember(Kind::Contact, record, &id, &sum).await?;
                if !input.is_empty()
                    && let Some((updated, _)) = people::update_person(self.db, &id, &input, None)
                        .await
                        .map_err(|e| e.message())?
                {
                    row = updated;
                }
                self.link(&id, companies).await?;
                self.publish(names::PERSON_UPDATED, &id, &person_event(&row));
                Ok(Written::Updated)
            }
            Err(error) => Err(error.message()),
        }
    }

    /// Links a person to the companies they aren't linked to yet; the first
    /// link they get is the primary one.
    async fn link(&self, person: &str, companies: &[String]) -> Result<(), String> {
        if companies.is_empty() {
            return Ok(());
        }
        let mut linked: Vec<String> = person_companies::Entity::find()
            .select_only()
            .column(person_companies::Column::CompanyId)
            .filter(person_companies::Column::PersonId.eq(person))
            .into_tuple()
            .all(&orm(self.db))
            .await
            .map_err(|e| db_message(&e))?;
        for company in companies {
            if linked.contains(company) {
                continue;
            }
            person_companies::Entity::insert(person_companies::ActiveModel {
                id: Set(generate_id("pc")),
                person_id: Set(person.to_owned()),
                company_id: Set(company.clone()),
                is_primary: Set(linked.is_empty()),
                ..Default::default()
            })
            .exec_without_returning(&orm(self.db))
            .await
            .map_err(|e| db_message(&e))?;
            linked.push(company.clone());
        }
        Ok(())
    }

    async fn deal(
        &self,
        record: &Record,
        known: Option<&Known>,
        companies: &[String],
        contacts: &[String],
        stage: Option<&Stage>,
    ) -> Result<Written, String> {
        let mut input = map::deal(&record.properties);
        if let Some(stage) = stage {
            input.insert("pipeline".to_owned(), json!(stage.pipeline_id));
            input.insert("stageId".to_owned(), json!(stage.id));
            input.insert("stage".to_owned(), json!(stage.id));
        }
        if let Some(company) = companies.first() {
            input.insert("customerId".to_owned(), json!(company));
        }
        if let Some(contact) = contacts.first() {
            input.insert("primaryContactId".to_owned(), json!(contact));
        }
        let sum = checksum(&input, &[]);
        if let Some(known) = known {
            if known.checksum.as_deref() == Some(&sum) {
                return Ok(Written::Unchanged);
            }
            let id = &known.internal_id;
            let moved = opportunities::update_opportunity(self.db, id, &input, None)
                .await
                .map_err(|e| e.message())?;
            touch_mapping(self.db, &known.mapping_id, &sum).await?;
            let Some(moved) = moved else {
                return Ok(Written::Unchanged);
            };
            for event in moved.events {
                self.publish(deal_event(event.action), id, &event.data);
            }
            return Ok(Written::Updated);
        }
        input.entry("name").or_insert_with(|| json!("HubSpot"));
        input.entry("customerId").or_insert_with(|| json!(""));
        input.insert("leadSource".to_owned(), json!("hubspot"));
        let closed = stage.and_then(Stage::closed_as);
        if let Some(status) = closed {
            input.insert("status".to_owned(), json!(status));
        }
        let created = opportunities::create_opportunity(self.db, &input, Some(self.connected_by))
            .await
            .map_err(|e| e.message())?;
        if closed.is_some() {
            // It closed when HubSpot says it did, not at the import.
            crm_opportunities::Entity::update_many()
                .col_expr(
                    crm_opportunities::Column::ActualCloseDate,
                    Expr::col(crm_opportunities::Column::CloseDate),
                )
                .filter(crm_opportunities::Column::Id.eq(&created.id))
                .exec(&orm(self.db))
                .await
                .map_err(|e| db_message(&e))?;
        }
        self.remember(Kind::Deal, record, &created.id, &sum).await?;
        self.publish(names::OPPORTUNITY_CREATED, &created.id, &created.event_data);
        Ok(Written::Created)
    }

    /// The `WeldCRM` stage of each stage these deals are on, by
    /// [`map::stage_key`]. A pipeline of `HubSpot`'s comes in whole, the
    /// first time a deal is on it; later only the stages it got since.
    async fn stages(&self, deals: &[Record]) -> Result<HashMap<String, Stage>, String> {
        let keys: Vec<String> = deals
            .iter()
            .filter_map(|deal| map::stage_key(&deal.properties))
            .collect();
        let mut found = self.stages_here(&keys).await?;
        if keys.iter().all(|key| found.contains_key(key)) {
            return Ok(found);
        }
        let answer = self.json("GET", "/crm/v3/pipelines/deals", None).await?;
        for pipeline in map::pipelines(&answer) {
            let all: Vec<String> = pipeline.stages.iter().map(|s| pipeline.key(s)).collect();
            if !all
                .iter()
                .any(|key| keys.contains(key) && !found.contains_key(key))
            {
                continue;
            }
            // The deals here may be on none of the stages that came in before.
            found.extend(self.stages_here(&all).await?);
            let pipeline_id = self.pipeline(&pipeline).await?;
            for (key, stage) in all.into_iter().zip(&pipeline.stages) {
                if let Entry::Vacant(missing) = found.entry(key) {
                    missing.insert(self.stage(&pipeline, &pipeline_id, stage).await?);
                }
            }
        }
        Ok(found)
    }

    /// The live stages here behind these keys.
    async fn stages_here(&self, keys: &[String]) -> Result<HashMap<String, Stage>, String> {
        use crm_pipeline_stages::Column;
        let keys: Vec<&str> = keys.iter().map(String::as_str).collect();
        let known = self.known("deal_stage", &keys).await?;
        let mut stages: HashMap<String, Stage> = crm_pipeline_stages::Entity::find()
            .filter(Column::Id.is_in(known.values().map(|k| k.internal_id.as_str())))
            .filter(Column::DeletedAt.is_null())
            .all(&orm(self.db))
            .await
            .map_err(|e| db_message(&e))?
            .into_iter()
            .map(|row| {
                let stage = Stage {
                    id: row.id.clone(),
                    pipeline_id: row.pipeline.unwrap_or_default(),
                    won: row.is_won == Some(true),
                    lost: row.is_lost == Some(true),
                };
                (row.id, stage)
            })
            .collect();
        Ok(known
            .into_iter()
            .filter_map(|(key, known)| Some((key, stages.remove(&known.internal_id)?)))
            .collect())
    }

    async fn pipeline(&self, pipeline: &Pipeline) -> Result<String, String> {
        let known = self.known("deal_pipeline", &[&pipeline.id]).await?;
        let known = known.get(&pipeline.id);
        if let Some(known) = known {
            let live = crm_pipelines::Entity::find_by_id(known.internal_id.clone())
                .filter(crm_pipelines::Column::DeletedAt.is_null())
                .one(&orm(self.db))
                .await
                .map_err(|e| db_message(&e))?;
            if live.is_some() {
                return Ok(known.internal_id.clone());
            }
        }
        let id = generate_id("pl");
        let name = map::cut(&format!("{} (HubSpot)", pipeline.label), 255);
        let at = now_at();
        crm_pipelines::Entity::insert(crm_pipelines::ActiveModel {
            id: Set(id.clone()),
            created_at: Set(at),
            updated_at: Set(at),
            name: Set(name.clone()),
            is_default: Set(Some(false)),
            is_archived: Set(Some(false)),
            ..Default::default()
        })
        .exec_without_returning(&orm(self.db))
        .await
        .map_err(|e| db_message(&e))?;
        self.point(known, "deal_pipeline", &pipeline.id, "pipeline", &id)
            .await?;
        self.publish(
            names::PIPELINE_CREATED,
            &id,
            &json!({ "id": id, "name": name }),
        );
        Ok(id)
    }

    async fn stage(
        &self,
        pipeline: &Pipeline,
        pipeline_id: &str,
        spec: &map::StageSpec,
    ) -> Result<Stage, String> {
        let key = pipeline.key(spec);
        let known = self.known("deal_stage", &[&key]).await?;
        let id = generate_id("pls");
        let at = now_at();
        crm_pipeline_stages::Entity::insert(crm_pipeline_stages::ActiveModel {
            id: Set(id.clone()),
            created_at: Set(at),
            updated_at: Set(at),
            name: Set(spec.name.clone()),
            position: Set(spec.position),
            probability: Set(Some(spec.probability)),
            pipeline: Set(Some(pipeline_id.to_owned())),
            is_default: Set(Some(false)),
            is_won: Set(Some(spec.won)),
            is_lost: Set(Some(spec.lost)),
            ..Default::default()
        })
        .exec_without_returning(&orm(self.db))
        .await
        .map_err(|e| db_message(&e))?;
        self.point(known.get(&key), "deal_stage", &key, "pipeline_stage", &id)
            .await?;
        self.publish(
            names::PIPELINE_STAGE_CREATED,
            &id,
            &json!({
                "id": id, "name": spec.name, "pipeline": pipeline_id, "position": spec.position,
            }),
        );
        Ok(Stage {
            id,
            pipeline_id: pipeline_id.to_owned(),
            won: spec.won,
            lost: spec.lost,
        })
    }

    /// Points a mapping at a row made anew here, or adds it.
    async fn point(
        &self,
        known: Option<&Known>,
        external_type: &str,
        external_id: &str,
        internal_type: &str,
        internal_id: &str,
    ) -> Result<(), String> {
        let Some(known) = known else {
            return insert_mapping(
                self.db,
                self.connection_id,
                external_type,
                external_id,
                internal_type,
                internal_id,
                None,
            )
            .await;
        };
        mappings::Entity::update_many()
            .col_expr(mappings::Column::InternalEntityId, Expr::value(internal_id))
            .col_expr(mappings::Column::UpdatedAt, Expr::value(now_at()))
            .filter(mappings::Column::Id.eq(&known.mapping_id))
            .exec(&orm(self.db))
            .await
            .map(|_| ())
            .map_err(|e| db_message(&e))
    }

    /// `HubSpot` merged records into `new`: the record here that was
    /// `primary` goes on as the merged one.
    async fn merged(&self, kind: Kind, primary: &str, new: &str) -> Result<(), String> {
        if primary == new {
            return Ok(());
        }
        let known = self.known(kind.entity_type(), &[primary, new]).await?;
        if known.contains_key(new) {
            return Ok(());
        }
        let Some(known) = known.get(primary) else {
            return Ok(());
        };
        mappings::Entity::update_many()
            .col_expr(mappings::Column::ExternalEntityId, Expr::value(new))
            .col_expr(mappings::Column::UpdatedAt, Expr::value(now_at()))
            .filter(mappings::Column::Id.eq(&known.mapping_id))
            .exec(&orm(self.db))
            .await
            .map(|_| ())
            .map_err(|e| db_message(&e))
    }
}

fn records(answer: &Value) -> Vec<Record> {
    answer["results"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|record| {
            Some(Record {
                id: map::id_text(&record["id"])?,
                properties: record["properties"]
                    .as_object()
                    .cloned()
                    .unwrap_or_default(),
            })
        })
        .collect()
}

/// What was written, to tell a record `HubSpot` changed from one it didn't.
fn checksum(input: &Map<String, Value>, links: &[String]) -> String {
    let mut keys: Vec<&String> = input.keys().collect();
    keys.sort();
    let mut hash = Sha256::new();
    for key in keys {
        hash.update(json!([key, input[key]]).to_string());
    }
    hash.update(json!(links).to_string());
    hex::encode(hash.finalize())
}

/// Leaves in `input` only what `row` has no value for.
fn keep_empty(input: &mut Map<String, Value>, row: &Value) {
    input.retain(|key, _| match row.get(key) {
        None | Some(Value::Null) => true,
        Some(Value::String(text)) => text.is_empty(),
        Some(_) => false,
    });
}

fn pick(row: &Value, keys: &[&str]) -> Value {
    keys.iter()
        .filter_map(|key| Some(((*key).to_owned(), row.get(key)?.clone())))
        .collect::<Map<_, _>>()
        .into()
}

fn company_event(row: &Value) -> Value {
    pick(row, &["id", "name", "website", "industry"])
}

fn person_event(row: &Value) -> Value {
    pick(
        row,
        &[
            "id",
            "firstName",
            "lastName",
            "fullName",
            "displayName",
            "email",
            "title",
        ],
    )
}

fn deal_event(action: &str) -> names::EventName {
    match action {
        "stage_changed" => names::OPPORTUNITY_STAGE_CHANGED,
        "won" => names::OPPORTUNITY_WON,
        "lost" => names::OPPORTUNITY_LOST,
        _ => names::OPPORTUNITY_UPDATED,
    }
}
