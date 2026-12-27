//! Visitor geo from a MaxMind DB (`.mmdb`) file, for a request that came
//! without a proxy's geo headers (`proxy::request_geo`): where panel-ingest
//! read Cloudflare's `request.cf`, this server looks the client address up.
//!
//! The image ships DB-IP's IP to City Lite (CC BY 4.0, <https://db-ip.com>)
//! at `/srv/geoip/dbip-city-lite.mmdb`, as of the month it was built;
//! MaxMind's GeoLite2 and GeoIP2 City files have the same layout and read
//! the same (`PANEL_GEOIP_FILE`). Only the country, region and city leave
//! this module: the address is looked up, never kept or logged (ADR
//! PANEL-006).

use std::net::IpAddr;
use std::path::Path;

use maxminddb::{MaxMindDbError, Reader};
use serde::Deserialize;
use time::OffsetDateTime;
use weldsuite_kit::validation::js_trim;

use super::proxy::{MAX_GEO, country};
use super::rows::Geo;
use super::url::slice_utf16;

/// Where a visitor is, by address.
pub(crate) trait GeoLookup: Send + Sync {
    /// The address's country, region and city; `None` when the database
    /// has no record of it.
    fn lookup(&self, address: IpAddr) -> Option<Geo>;
}

/// Which network an address belongs to.
pub(crate) trait AsnLookup: Send + Sync {
    /// The address's autonomous system number; `None` when the database
    /// has no record of it.
    fn asn(&self, address: IpAddr) -> Option<u32>;
}

/// A network database, read into memory (about 10 MB for DB-IP's ASN Lite,
/// which the image ships beside City Lite; `MaxMind`'s GeoLite2 ASN has the
/// same layout). The bot filter asks it whether a visitor comes from a data
/// centre; the address is never kept.
#[derive(Debug)]
pub struct AsnDatabase {
    reader: Reader<Vec<u8>>,
}

impl AsnDatabase {
    /// Reads the file at `path`.
    ///
    /// # Errors
    ///
    /// When the file can't be read or is no MaxMind DB.
    pub fn open(path: impl AsRef<Path>) -> Result<Self, MaxMindDbError> {
        Ok(Self {
            reader: Reader::open_readfile(path)?,
        })
    }

    /// A database from the bytes of its file.
    ///
    /// # Errors
    ///
    /// When the bytes are no MaxMind DB.
    pub fn from_bytes(bytes: Vec<u8>) -> Result<Self, MaxMindDbError> {
        Ok(Self {
            reader: Reader::from_source(bytes)?,
        })
    }
}

#[derive(Deserialize)]
struct AsnRecord {
    autonomous_system_number: Option<u32>,
}

impl AsnLookup for AsnDatabase {
    fn asn(&self, address: IpAddr) -> Option<u32> {
        self.reader
            .lookup(unmapped(address))
            .ok()?
            .decode::<AsnRecord>()
            .ok()??
            .autonomous_system_number
    }
}

/// `::ffff:198.51.100.9` is an IPv4 visitor seen through a dual-stack socket.
fn unmapped(address: IpAddr) -> IpAddr {
    match address {
        IpAddr::V6(v6) => v6.to_ipv4_mapped().map_or(address, IpAddr::V4),
        IpAddr::V4(_) => address,
    }
}

/// A geo database, read into memory (about 125 MB for DB-IP's City Lite;
/// mapping the file instead would take `unsafe`).
#[derive(Debug)]
pub struct GeoDatabase {
    reader: Reader<Vec<u8>>,
}

impl GeoDatabase {
    /// Reads the file at `path`.
    ///
    /// # Errors
    ///
    /// When the file can't be read or is no MaxMind DB.
    pub fn open(path: impl AsRef<Path>) -> Result<Self, MaxMindDbError> {
        Ok(Self {
            reader: Reader::open_readfile(path)?,
        })
    }

    /// A database from the bytes of its file.
    ///
    /// # Errors
    ///
    /// When the bytes are no MaxMind DB.
    pub fn from_bytes(bytes: Vec<u8>) -> Result<Self, MaxMindDbError> {
        Ok(Self {
            reader: Reader::from_source(bytes)?,
        })
    }

    /// What the file is, for the log: its type and build date
    /// (`DBIP-City-Lite built 2026-11-01`).
    #[must_use]
    pub fn describe(&self) -> String {
        let metadata = self.reader.metadata();
        let built = i64::try_from(metadata.build_epoch)
            .ok()
            .and_then(|seconds| OffsetDateTime::from_unix_timestamp(seconds).ok())
            .map(|built| built.date().to_string())
            .unwrap_or_default();
        format!("{} built {built}", metadata.database_type)
    }
}

impl GeoLookup for GeoDatabase {
    fn lookup(&self, address: IpAddr) -> Option<Geo> {
        // An IPv6 address in an IPv4-only file, or a record that doesn't
        // decode, has no geo either.
        let record = self
            .reader
            .lookup(unmapped(address))
            .ok()?
            .decode::<CityRecord<'_>>()
            .ok()??;
        let geo = Geo {
            country: record
                .country
                .and_then(|country_record| country_record.iso_code)
                .and_then(country),
            region: record.subdivisions.first().and_then(Place::english_name),
            city: record.city.as_ref().and_then(Place::english_name),
        };
        (geo != Geo::default()).then_some(geo)
    }
}

/// The same database answers other modules' "which country is this caller
/// in" (onboarding's country picker), so a pod loads it once.
impl weldsuite_ports::CountryLookup for GeoDatabase {
    fn country(&self, address: IpAddr) -> Option<String> {
        self.lookup(address)?.country
    }
}

/// What WeldPanel keeps of a City record (the GeoIP2 City layout, which
/// DB-IP's City Lite shares); the rest of it is skipped.
#[derive(Deserialize)]
struct CityRecord<'a> {
    #[serde(borrow)]
    country: Option<CountryRecord<'a>>,
    /// The largest first: the region is the first one.
    #[serde(borrow, default)]
    subdivisions: Vec<Place<'a>>,
    #[serde(borrow)]
    city: Option<Place<'a>>,
}

#[derive(Deserialize)]
struct CountryRecord<'a> {
    iso_code: Option<&'a str>,
}

/// A subdivision or a city, named in English as Cloudflare's `request.cf`
/// names them (`North Holland`, `Amsterdam`).
#[derive(Deserialize)]
struct Place<'a> {
    #[serde(borrow)]
    names: Option<Names<'a>>,
}

#[derive(Deserialize)]
struct Names<'a> {
    en: Option<&'a str>,
}

impl Place<'_> {
    /// The English name, trimmed and cut to 100 UTF-16 units; `None` when
    /// empty.
    fn english_name(&self) -> Option<String> {
        let name = slice_utf16(js_trim(self.names.as_ref()?.en?), MAX_GEO);
        (!name.is_empty()).then_some(name)
    }
}

#[cfg(test)]
pub(crate) mod test_database {
    //! A tiny MaxMind DB written in memory, so the tests need no third-party
    //! file: an IPv4 search tree with 24-bit records, the data section and
    //! the metadata, as the MaxMind DB format describes them.

    /// A value in the data section.
    pub(crate) enum Value {
        Text(&'static str),
        Map(Vec<(&'static str, Value)>),
        List(Vec<Value>),
        U16(u16),
        U32(u32),
        U64(u64),
    }

    /// A control byte: the type in the top three bits (an extended type,
    /// above 7, as 0 with the type less 7 in the next byte) and a size
    /// below 29 in the rest, or 29 and the remainder in a byte of its own.
    fn control(out: &mut Vec<u8>, kind: u8, size: usize) {
        let size = u8::try_from(size).expect("a small value");
        let (size, more) = if size < 29 {
            (size, None)
        } else {
            (29, Some(size - 29))
        };
        if kind > 7 {
            out.extend([size, kind - 7]);
        } else {
            out.push((kind << 5) | size);
        }
        out.extend(more);
    }

    fn encode(out: &mut Vec<u8>, value: &Value) {
        match value {
            Value::Text(text) => {
                control(out, 2, text.len());
                out.extend_from_slice(text.as_bytes());
            }
            Value::Map(entries) => {
                control(out, 7, entries.len());
                for (key, value) in entries {
                    encode(out, &Value::Text(key));
                    encode(out, value);
                }
            }
            Value::List(items) => {
                control(out, 11, items.len());
                for item in items {
                    encode(out, item);
                }
            }
            Value::U16(number) => {
                control(out, 5, 2);
                out.extend(number.to_be_bytes());
            }
            Value::U32(number) => {
                control(out, 6, 4);
                out.extend(number.to_be_bytes());
            }
            Value::U64(number) => {
                control(out, 9, 8);
                out.extend(number.to_be_bytes());
            }
        }
    }

    #[derive(Clone, Copy)]
    enum Record {
        Empty,
        Node(usize),
        Data(usize),
    }

    /// The bytes of a database (`DBIP-City-Lite`, built 2026-11-01) with
    /// these IPv4 networks (address, prefix length) and their records.
    pub(crate) fn build(networks: Vec<([u8; 4], u32, Value)>) -> Vec<u8> {
        let mut nodes = vec![[Record::Empty; 2]];
        let mut data = Vec::new();
        for (address, prefix, record) in networks {
            let offset = data.len();
            encode(&mut data, &record);
            let address = u32::from_be_bytes(address);
            let mut node = 0;
            for depth in 0..prefix {
                let side = usize::from((address >> (31 - depth)) & 1 == 1);
                if depth + 1 == prefix {
                    nodes[node][side] = Record::Data(offset);
                } else if let Record::Node(next) = nodes[node][side] {
                    node = next;
                } else {
                    nodes.push([Record::Empty; 2]);
                    let next = nodes.len() - 1;
                    nodes[node][side] = Record::Node(next);
                    node = next;
                }
            }
        }
        let node_count = nodes.len();
        let mut out = Vec::new();
        for node in &nodes {
            for record in node {
                let value = match *record {
                    Record::Empty => node_count,
                    Record::Node(next) => next,
                    Record::Data(offset) => node_count + 16 + offset,
                };
                let value = u32::try_from(value).expect("a 24-bit record");
                out.extend(&value.to_be_bytes()[1..]);
            }
        }
        out.extend([0; 16]);
        out.extend(data);
        out.extend(b"\xAB\xCD\xEFMaxMind.com");
        encode(
            &mut out,
            &Value::Map(vec![
                ("binary_format_major_version", Value::U16(2)),
                ("binary_format_minor_version", Value::U16(0)),
                ("build_epoch", Value::U64(1_793_491_200)),
                ("database_type", Value::Text("DBIP-City-Lite")),
                ("description", Value::Map(vec![("en", Value::Text("test"))])),
                ("ip_version", Value::U16(4)),
                ("languages", Value::List(vec![Value::Text("en")])),
                (
                    "node_count",
                    Value::U32(u32::try_from(node_count).expect("few nodes")),
                ),
                ("record_size", Value::U16(24)),
            ]),
        );
        out
    }
}

#[cfg(test)]
mod tests {
    use super::test_database::{Value, build};
    use super::*;

    fn named(name: &'static str) -> Value {
        Value::Map(vec![(
            "names",
            Value::Map(vec![("de", Value::Text("Name")), ("en", Value::Text(name))]),
        )])
    }

    fn database() -> GeoDatabase {
        GeoDatabase::from_bytes(build(vec![
            (
                [81, 2, 69, 0],
                24,
                Value::Map(vec![
                    (
                        "city",
                        Value::Map(vec![(
                            "names",
                            Value::Map(vec![("en", Value::Text("  London "))]),
                        )]),
                    ),
                    ("continent", Value::Map(vec![("code", Value::Text("EU"))])),
                    ("country", Value::Map(vec![("iso_code", Value::Text("GB"))])),
                    (
                        "subdivisions",
                        Value::List(vec![named("England"), named("Greater London")]),
                    ),
                ]),
            ),
            (
                [175, 16, 199, 0],
                24,
                Value::Map(vec![(
                    "country",
                    Value::Map(vec![("iso_code", Value::Text("cn"))]),
                )]),
            ),
            (
                [198, 51, 100, 0],
                24,
                Value::Map(vec![("city", Value::Map(vec![]))]),
            ),
        ]))
        .expect("a database")
    }

    fn lookup(database: &GeoDatabase, address: &str) -> Option<Geo> {
        database.lookup(address.parse().expect("an address"))
    }

    #[test]
    fn finds_the_country_region_and_city() {
        let database = database();
        let london = Geo {
            country: Some("GB".to_owned()),
            region: Some("England".to_owned()),
            city: Some("London".to_owned()),
        };
        assert_eq!(lookup(&database, "81.2.69.160"), Some(london.clone()));
        assert_eq!(lookup(&database, "81.2.69.0"), Some(london.clone()));
        assert_eq!(lookup(&database, "::ffff:81.2.69.160"), Some(london));
        assert_eq!(
            lookup(&database, "175.16.199.7"),
            Some(Geo {
                country: Some("CN".to_owned()),
                region: None,
                city: None,
            })
        );
    }

    #[test]
    fn tells_other_modules_the_country() {
        use weldsuite_ports::CountryLookup;
        let database = database();
        let country = |address: &str| database.country(address.parse().expect("an address"));
        assert_eq!(country("81.2.69.160").as_deref(), Some("GB"));
        assert_eq!(country("175.16.199.7").as_deref(), Some("CN"));
        assert_eq!(country("10.0.0.1"), None);
    }

    #[test]
    fn has_nothing_for_an_address_it_does_not_know() {
        let database = database();
        assert_eq!(lookup(&database, "81.2.70.1"), None);
        assert_eq!(lookup(&database, "10.0.0.1"), None);
        // A record without a place is no geo.
        assert_eq!(lookup(&database, "198.51.100.9"), None);
        // An IPv4-only file can't look IPv6 up.
        assert_eq!(lookup(&database, "2001:db8::1"), None);
    }

    #[test]
    fn finds_the_network_of_an_address() {
        let networks = AsnDatabase::from_bytes(build(vec![(
            [198, 51, 100, 0],
            24,
            Value::Map(vec![
                ("autonomous_system_number", Value::U32(16_509)),
                ("autonomous_system_organization", Value::Text("Amazon")),
            ]),
        )]))
        .expect("a database");
        let asn = |address: &str| networks.asn(address.parse().expect("an address"));
        assert_eq!(asn("198.51.100.9"), Some(16_509));
        assert_eq!(asn("::ffff:198.51.100.9"), Some(16_509));
        assert_eq!(asn("203.0.113.7"), None);
    }

    #[test]
    fn says_what_the_file_is() {
        assert_eq!(database().describe(), "DBIP-City-Lite built 2026-11-01");
    }

    #[test]
    fn refuses_a_file_that_is_no_database() {
        assert!(GeoDatabase::from_bytes(b"not a database".to_vec()).is_err());
    }

    /// The real thing, where a file is at hand:
    /// `PANEL_GEOIP_TEST_FILE=dbip-city-lite.mmdb cargo test -p weldsuite-panel geoip`.
    #[test]
    fn reads_a_real_city_file() {
        let Some(path) = std::env::var_os("PANEL_GEOIP_TEST_FILE") else {
            return;
        };
        let database = GeoDatabase::open(path).expect("a database");
        // Google's public resolver, which every geo database places.
        let geo = lookup(&database, "8.8.8.8").expect("a place");
        assert_eq!(geo.country.as_deref(), Some("US"));
        assert!(geo.region.is_some() && geo.city.is_some(), "{geo:?}");
        assert!(lookup(&database, "2001:4860:4860::8888").is_some());
        assert_eq!(lookup(&database, "127.0.0.1"), None);
    }
}
