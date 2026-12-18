//! Where an address is: the install's IP geo database, which WeldPanel's
//! collector loads (`PANEL_GEOIP_FILE`), for a module that wants a caller's
//! country without naming the panel crate. On Global, Cloudflare's
//! `request.cf.country` answered this.

use std::collections::HashMap;
use std::net::IpAddr;

/// Looks an address's country up. The address is only looked up: an
/// implementation never keeps or logs it.
pub trait CountryLookup: Send + Sync {
    /// The ISO 3166-1 alpha-2 code of the address's country, upper case;
    /// `None` when the database has no record of it.
    fn country(&self, address: IpAddr) -> Option<String>;
}

/// A fixed table, for tests.
#[derive(Debug, Clone, Default)]
pub struct StaticCountries(HashMap<IpAddr, String>);

impl StaticCountries {
    /// The table with `address` in `country`.
    #[must_use]
    pub fn with(mut self, address: IpAddr, country: &str) -> Self {
        self.0.insert(address, country.to_owned());
        self
    }
}

impl CountryLookup for StaticCountries {
    fn country(&self, address: IpAddr) -> Option<String> {
        self.0.get(&address).cloned()
    }
}
