//! Offices, who reaches them, and devices.

use std::collections::BTreeSet;
use std::time::Duration;

use serde_json::json;

use crate::Workspace;
use crate::api::{Group, Network, Peer, Policy, SetupKey, VpnError};
use crate::lan::Lan;

/// A person's group starts with this.
const PERSON: &str = "person:";

/// How long a device has to join once it is let in. It joins right away.
const KEY_LIFETIME: Duration = Duration::from_hours(1);

/// The group that holds `user_id`'s devices.
pub fn person_group(user_id: &str) -> String {
    format!("{PERSON}{user_id}")
}

/// The group that holds an office's gateways.
fn gateway_group(office_id: &str) -> String {
    format!("office:{office_id}:gateway")
}

/// The group that holds an office's address ranges.
fn lan_group(office_id: &str) -> String {
    format!("office:{office_id}:lan")
}

/// The policy that lets people reach an office.
fn access_policy(office_id: &str) -> String {
    format!("office:{office_id}")
}

/// An office people reach from elsewhere.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Office {
    pub id: String,
    pub name: String,
    /// The addresses of the office network.
    pub lan: Lan,
    /// The same network under a second range, for people whose own network
    /// has the office's addresses.
    pub alias: Lan,
    /// The ids of the people who may reach it, in order.
    pub people: Vec<String>,
}

/// What an office is made from.
#[derive(Debug, Clone, Copy)]
pub struct NewOffice<'a> {
    pub name: &'a str,
    pub lan: Lan,
    pub people: &'a [String],
}

/// A device, and whose it is.
#[derive(Debug, Clone)]
pub struct Device {
    pub peer: Peer,
    /// The person it belongs to; `None` for a gateway.
    pub person: Option<String>,
    /// The office it is the gateway of.
    pub office: Option<String>,
}

/// A workspace's account as one read found it.
#[derive(Debug, Clone)]
pub struct Snapshot {
    groups: Vec<Group>,
    networks: Vec<Network>,
    policies: Vec<Policy>,
    peers: Vec<Peer>,
}

impl Office {
    /// Whether its own addresses say which office is meant, for someone who
    /// reaches `offices`. Not when another of them has the same ones: then
    /// only the second addresses do.
    pub fn is_direct(&self, offices: &[Self]) -> bool {
        !offices
            .iter()
            .any(|other| other.id != self.id && other.lan.overlaps(self.lan))
    }
}

impl Snapshot {
    /// The offices, by name.
    pub fn offices(&self) -> Vec<Office> {
        let mut offices: Vec<Office> = self
            .networks
            .iter()
            .filter_map(|network| {
                let ranges = Ranges::read(network.description.as_deref()?)?;
                Some(Office {
                    id: network.id.clone(),
                    name: network.name.clone(),
                    lan: ranges.lan,
                    alias: ranges.alias,
                    people: self.people_of(&network.id),
                })
            })
            .collect();
        offices.sort_by(|a, b| (&a.name, &a.id).cmp(&(&b.name, &b.id)));
        offices
    }

    pub fn office(&self, id: &str) -> Option<Office> {
        self.offices().into_iter().find(|office| office.id == id)
    }

    fn policy(&self, office_id: &str) -> Option<&Policy> {
        let name = access_policy(office_id);
        self.policies.iter().find(|policy| policy.name == name)
    }

    fn people_of(&self, office_id: &str) -> Vec<String> {
        let people: BTreeSet<&str> = self
            .policy(office_id)
            .into_iter()
            .flat_map(|policy| &policy.rules)
            .flat_map(|rule| rule.sources.iter().flatten())
            .filter_map(|group| group.name.strip_prefix(PERSON))
            .collect();
        people.into_iter().map(ToOwned::to_owned).collect()
    }

    /// Every device, gateways included.
    pub fn devices(&self) -> Vec<Device> {
        self.peers
            .iter()
            .map(|peer| {
                let names = || peer.groups.iter().map(|group| group.name.as_str());
                Device {
                    person: names()
                        .find_map(|name| name.strip_prefix(PERSON))
                        .map(ToOwned::to_owned),
                    office: names()
                        .find_map(|name| name.strip_prefix("office:")?.strip_suffix(":gateway"))
                        .map(ToOwned::to_owned),
                    peer: peer.clone(),
                }
            })
            .collect()
    }

    /// Everyone who has a group here, so has or had a device or an office.
    pub fn people(&self) -> Vec<String> {
        self.groups
            .iter()
            .filter_map(|group| group.name.strip_prefix(PERSON))
            .map(ToOwned::to_owned)
            .collect()
    }

    fn group(&self, name: &str) -> Option<&Group> {
        self.groups.iter().find(|group| group.name == name)
    }
}

/// An office's ranges, as its network's description keeps them.
#[derive(Clone, Copy)]
struct Ranges {
    lan: Lan,
    alias: Lan,
}

impl Ranges {
    fn read(description: &str) -> Option<Self> {
        let value: serde_json::Value = serde_json::from_str(description).ok()?;
        Some(Self {
            lan: Lan::parse(value["lan"].as_str()?)?,
            alias: Lan::parse(value["alias"].as_str()?)?,
        })
    }

    fn write(self) -> String {
        json!({
            "lan": self.lan.to_string(),
            "alias": self.alias.to_string(),
        })
        .to_string()
    }
}

impl Workspace<'_> {
    /// Everything the screens show, read at once.
    ///
    /// # Errors
    ///
    /// The control server doesn't answer.
    pub async fn snapshot(&self) -> Result<Snapshot, VpnError> {
        // The first request makes the account, so it goes alone.
        let groups = self.list("groups").await?;
        let (networks, policies, peers) = tokio::try_join!(
            self.list("networks"),
            self.list("policies"),
            self.list("peers"),
        )?;
        Ok(Snapshot {
            groups,
            networks,
            policies,
            peers,
        })
    }

    /// Adds an office. `None` when no second range is left for it.
    ///
    /// # Errors
    ///
    /// The control server refuses or doesn't answer; what was made of the
    /// office is taken back.
    pub async fn create_office(&self, new: NewOffice<'_>) -> Result<Option<Office>, VpnError> {
        let snapshot = self.snapshot().await?;
        let others = snapshot.offices();
        let taken: Vec<Lan> = others
            .iter()
            .flat_map(|office| [office.lan, office.alias])
            .collect();
        let Some(alias) = new.lan.alias(&taken) else {
            return Ok(None);
        };
        let ranges = Ranges {
            lan: new.lan,
            alias,
        };
        let id = self
            .put(
                "POST",
                "networks",
                &json!({ "name": new.name, "description": ranges.write() }),
            )
            .await?;
        if let Err(error) = self.furnish(&snapshot, &id, ranges, new.people).await {
            // The first error is the one to report.
            let _ = self.remove_office(&id).await;
            return Err(error);
        }
        Ok(self.snapshot().await?.office(&id))
    }

    /// The ranges, the gateways and the people of a new office.
    async fn furnish(
        &self,
        snapshot: &Snapshot,
        id: &str,
        ranges: Ranges,
        people: &[String],
    ) -> Result<(), VpnError> {
        let gateways = self
            .ensure_group(&snapshot.groups, &gateway_group(id))
            .await?;
        let lan = self.ensure_group(&snapshot.groups, &lan_group(id)).await?;
        // Both, also when another office has the same addresses: a gateway
        // passes on what its own range allows, after it swapped a second
        // address for the real one.
        for (name, range) in [
            ("addresses", ranges.lan),
            ("second addresses", ranges.alias),
        ] {
            self.put(
                "POST",
                &format!("networks/{id}/resources"),
                &json!({
                    "name": format!("{id} {name}"),
                    "address": range.to_string(),
                    "enabled": true,
                    "groups": [lan],
                }),
            )
            .await?;
        }
        self.put(
            "POST",
            &format!("networks/{id}/routers"),
            &json!({
                "peer_groups": [gateways],
                // The office's own devices answer the gateway, so nothing
                // changes on the office's router.
                "masquerade": true,
                "metric": 9999,
                "enabled": true,
            }),
        )
        .await?;
        self.grant(snapshot, id, &lan, people).await
    }

    /// Lets exactly `people` reach an office.
    async fn grant(
        &self,
        snapshot: &Snapshot,
        id: &str,
        lan: &str,
        people: &[String],
    ) -> Result<(), VpnError> {
        let policy = snapshot.policy(id).map(|policy| policy.id.as_str());
        let mut sources = Vec::with_capacity(people.len());
        for person in people {
            sources.push(
                self.ensure_group(&snapshot.groups, &person_group(person))
                    .await?,
            );
        }
        self.write_policy(id, policy, &sources, lan).await
    }

    /// The policy from `sources` to an office's range; none without sources.
    async fn write_policy(
        &self,
        office_id: &str,
        policy: Option<&str>,
        sources: &[String],
        lan: &str,
    ) -> Result<(), VpnError> {
        if sources.is_empty() {
            return match policy {
                Some(policy) => self.delete(&format!("policies/{policy}")).await,
                None => Ok(()),
            };
        }
        let name = access_policy(office_id);
        let body = json!({
            "name": name,
            "enabled": true,
            "rules": [{
                "name": name,
                "enabled": true,
                "action": "accept",
                "protocol": "all",
                // People reach the office; the office doesn't reach them.
                "bidirectional": false,
                "sources": sources,
                "destinations": [lan],
            }],
        });
        match policy {
            Some(policy) => self.put("PUT", &format!("policies/{policy}"), &body).await,
            None => self.put("POST", "policies", &body).await,
        }
        .map(drop)
    }

    /// Renames an office, or changes who may reach it. `None` leaves
    /// something as it is.
    ///
    /// # Errors
    ///
    /// [`VpnError::NotFound`] when there is no such office.
    pub async fn update_office(
        &self,
        id: &str,
        name: Option<&str>,
        people: Option<&[String]>,
    ) -> Result<Office, VpnError> {
        let snapshot = self.snapshot().await?;
        let office = snapshot.office(id).ok_or(VpnError::NotFound)?;
        if let Some(name) = name {
            let ranges = Ranges {
                lan: office.lan,
                alias: office.alias,
            };
            self.put(
                "PUT",
                &format!("networks/{id}"),
                &json!({ "name": name, "description": ranges.write() }),
            )
            .await?;
        }
        if let Some(people) = people {
            let lan = self.ensure_group(&snapshot.groups, &lan_group(id)).await?;
            self.grant(&snapshot, id, &lan, people).await?;
        }
        self.snapshot().await?.office(id).ok_or(VpnError::NotFound)
    }

    /// Removes an office with its gateways. Nobody reaches it any more.
    ///
    /// # Errors
    ///
    /// The control server doesn't answer. What is left can be removed by
    /// asking again.
    pub async fn remove_office(&self, id: &str) -> Result<(), VpnError> {
        let snapshot = self.snapshot().await?;
        if let Some(policy) = snapshot.policy(id) {
            self.delete(&format!("policies/{}", policy.id)).await?;
        }
        let gateways = snapshot.group(&gateway_group(id));
        if let Some(group) = gateways {
            self.disconnect(group).await?;
        }
        self.delete(&format!("networks/{id}")).await?;
        for group in gateways.into_iter().chain(snapshot.group(&lan_group(id))) {
            self.delete(&format!("groups/{}", group.id)).await?;
        }
        Ok(())
    }

    /// Takes every device of `group` off the network, and the keys that would
    /// let another one in.
    async fn disconnect(&self, group: &Group) -> Result<(), VpnError> {
        // Keys first: a device that joins in between is still in the group.
        for key in self.list::<SetupKey>("setup-keys").await? {
            if key.auto_groups.contains(&group.id) {
                self.delete(&format!("setup-keys/{}", key.id)).await?;
            }
        }
        let peers: Vec<Peer> = self.list("peers").await?;
        for peer in peers {
            if peer.groups.iter().any(|member| member.id == group.id) {
                self.delete(&format!("peers/{}", peer.id)).await?;
            }
        }
        Ok(())
    }

    /// Lets one device of `user_id` join, and answers its key. The label is
    /// what the control server's own log calls it.
    ///
    /// # Errors
    ///
    /// The control server doesn't answer.
    pub async fn admit_device(&self, user_id: &str, label: &str) -> Result<String, VpnError> {
        let groups = self.list("groups").await?;
        let group = self.ensure_group(&groups, &person_group(user_id)).await?;
        let key = self.one_off_key(label, &group, KEY_LIFETIME).await?;
        Ok(key.key)
    }

    /// Lets one device join as a gateway of an office, and answers its key.
    ///
    /// # Errors
    ///
    /// [`VpnError::NotFound`] when there is no such office.
    pub async fn admit_gateway(
        &self,
        office_id: &str,
        label: &str,
    ) -> Result<(Office, String), VpnError> {
        let snapshot = self.snapshot().await?;
        let office = snapshot.office(office_id).ok_or(VpnError::NotFound)?;
        let group = snapshot
            .group(&gateway_group(office_id))
            .ok_or(VpnError::NotFound)?;
        let key = self.one_off_key(label, &group.id, KEY_LIFETIME).await?;
        Ok((office, key.key))
    }

    /// Takes one device off the network.
    ///
    /// # Errors
    ///
    /// The control server doesn't answer.
    pub async fn remove_device(&self, id: &str) -> Result<(), VpnError> {
        self.delete(&format!("peers/{id}")).await
    }

    /// Takes a person who left the workspace off the network: their devices,
    /// the keys they haven't used and every office they could reach.
    ///
    /// # Errors
    ///
    /// The control server doesn't answer; asking again finishes it.
    pub async fn remove_person(&self, user_id: &str) -> Result<(), VpnError> {
        let snapshot = self.snapshot().await?;
        let Some(group) = snapshot.group(&person_group(user_id)) else {
            return Ok(());
        };
        self.disconnect(group).await?;
        for office in snapshot.offices() {
            if !office.people.iter().any(|person| person == user_id) {
                continue;
            }
            let Some(policy) = snapshot.policy(&office.id) else {
                continue;
            };
            let ids = |pick: fn(&crate::api::Rule) -> &Option<Vec<Group>>| -> Vec<String> {
                policy
                    .rules
                    .iter()
                    .flat_map(|rule| pick(rule).iter().flatten())
                    .map(|group| group.id.clone())
                    .collect()
            };
            let mut sources = ids(|rule| &rule.sources);
            sources.retain(|id| *id != group.id);
            let lan = ids(|rule| &rule.destinations);
            let Some(lan) = lan.first() else { continue };
            self.write_policy(&office.id, Some(&policy.id), &sources, lan)
                .await?;
        }
        self.delete(&format!("groups/{}", group.id)).await
    }
}
