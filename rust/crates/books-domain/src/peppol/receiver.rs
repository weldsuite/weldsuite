//! Where an e-invoice for a contact goes: the id on the contact, else the
//! first of its chamber of commerce and VAT numbers the network knows.

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter};
use serde_json::{Value, json};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{companies, parties};

use super::access_point::{AccessPointError, Lookup};
use super::messages::Connection;
use super::participant::{ParticipantId, candidates};
use crate::address::normalize_postal_address;

/// A contact as an e-invoice needs it.
#[derive(Debug, Clone, Default)]
pub struct Contact {
    pub name: Option<String>,
    /// `parties.peppol_id`, set by a person.
    pub peppol_id: Option<ParticipantId>,
    pub vat: Option<String>,
    pub registration: Option<String>,
    /// Normalized.
    pub address: Option<Value>,
}

fn filled(value: Option<String>) -> Option<String> {
    value.filter(|v| !v.trim().is_empty())
}

impl Contact {
    /// The contact and its company; empty for one that is gone.
    ///
    /// # Errors
    ///
    /// The database's.
    pub async fn load(db: &PgPool, id: Option<&str>) -> Result<Self, DbErr> {
        let Some(id) = id.filter(|id| !id.is_empty()) else {
            return Ok(Self::default());
        };
        let Some(party) = parties::Entity::find_by_id(id.to_owned())
            .filter(parties::Column::DeletedAt.is_null())
            .one(&orm(db))
            .await?
        else {
            return Ok(Self::default());
        };
        let company = match party.company_id.clone().filter(|c| !c.is_empty()) {
            Some(id) => {
                companies::Entity::find_by_id(id)
                    .filter(companies::Column::DeletedAt.is_null())
                    .one(&orm(db))
                    .await?
            }
            None => None,
        };
        let address = normalize_postal_address(party.billing_address.as_ref()).or_else(|| {
            normalize_postal_address(company.as_ref().and_then(|c| c.primary_address.as_ref()))
        });
        Ok(Self {
            // The registered name, as the network's directories have it.
            name: filled(company.as_ref().map(|c| c.name.clone()))
                .or_else(|| filled(party.display_name)),
            peppol_id: party.peppol_id.as_deref().and_then(ParticipantId::parse),
            vat: filled(company.as_ref().and_then(|c| c.vat_number.clone())),
            registration: filled(company.and_then(|c| c.registration_number)),
            address,
        })
    }

    /// The ids to look for, the likeliest first. An id a person set is the
    /// only one.
    pub fn ids(&self) -> Vec<ParticipantId> {
        if let Some(id) = &self.peppol_id {
            return vec![id.clone()];
        }
        candidates(
            self.address.as_ref().and_then(|a| a["country"].as_str()),
            self.registration.as_deref(),
            self.vat.as_deref(),
        )
    }
}

/// A receiver and what the network said of it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Receiver {
    pub id: ParticipantId,
    pub found: Lookup,
}

impl Receiver {
    /// Whether it takes this kind of document.
    pub fn takes(&self, credit_note: bool) -> bool {
        self.found.registered
            && if credit_note {
                self.found.credit_notes
            } else {
                self.found.invoices
            }
    }

    pub fn to_json(&self) -> Value {
        json!({
            "id": self.id.to_string(),
            "registered": self.found.registered,
            "invoices": self.found.invoices,
            "creditNotes": self.found.credit_notes,
            "name": self.found.name,
        })
    }
}

/// The first of `ids` that is on the network; the first one, not
/// registered, when none is. `None` for no ids.
///
/// # Errors
///
/// The access point's.
pub async fn find(
    connection: &Connection,
    ids: &[ParticipantId],
) -> Result<Option<Receiver>, AccessPointError> {
    for id in ids {
        let found = connection.access.lookup(connection.key(), id).await?;
        if found.registered {
            return Ok(Some(Receiver {
                id: id.clone(),
                found,
            }));
        }
    }
    Ok(ids.first().map(|id| Receiver {
        id: id.clone(),
        found: Lookup::default(),
    }))
}
