//! Small helpers: CRC32C (the OSV bucket publishes it next to MD5), hashing
//! while streaming, timestamps and atomic file writes.

use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use base64::Engine as _;
use md5::{Digest as _, Md5};
use sha2::Sha256;
use time::{Date, Month, OffsetDateTime};

const CRC32C_POLY: u32 = 0x82F6_3B78;

#[allow(clippy::cast_possible_truncation, reason = "i is below 256")]
const fn crc32c_table() -> [u32; 256] {
    let mut table = [0_u32; 256];
    let mut i = 0;
    while i < 256 {
        let mut crc = i as u32;
        let mut bit = 0;
        while bit < 8 {
            crc = if crc & 1 == 1 {
                (crc >> 1) ^ CRC32C_POLY
            } else {
                crc >> 1
            };
            bit += 1;
        }
        table[i] = crc;
        i += 1;
    }
    table
}

static CRC32C_TABLE: [u32; 256] = crc32c_table();

/// CRC-32C (Castagnoli), as GCS's `x-goog-hash: crc32c=` carries it.
#[derive(Debug, Clone)]
pub(super) struct Crc32c(u32);

impl Crc32c {
    pub(super) fn new() -> Self {
        Self(!0)
    }

    pub(super) fn update(&mut self, bytes: &[u8]) {
        let mut crc = self.0;
        for byte in bytes {
            crc = CRC32C_TABLE[usize::from(crc.to_le_bytes()[0] ^ byte)] ^ (crc >> 8);
        }
        self.0 = crc;
    }

    pub(super) fn finish(&self) -> u32 {
        !self.0
    }
}

/// MD5, SHA-256 and CRC-32C of a stream, computed while it is written out.
pub(super) struct Digests {
    md5: Md5,
    sha256: Sha256,
    crc32c: Crc32c,
    pub(super) bytes: u64,
}

/// The finished digests.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Digest {
    pub(super) md5: Vec<u8>,
    pub(super) sha256: String,
    pub(super) crc32c: u32,
    pub(super) bytes: u64,
}

impl Digests {
    pub(super) fn new() -> Self {
        Self {
            md5: Md5::new(),
            sha256: Sha256::new(),
            crc32c: Crc32c::new(),
            bytes: 0,
        }
    }

    pub(super) fn update(&mut self, chunk: &[u8]) {
        self.md5.update(chunk);
        self.sha256.update(chunk);
        self.crc32c.update(chunk);
        self.bytes += chunk.len() as u64;
    }

    pub(super) fn finish(self) -> Digest {
        Digest {
            md5: self.md5.finalize().to_vec(),
            sha256: hex::encode(self.sha256.finalize()),
            crc32c: self.crc32c.finish(),
            bytes: self.bytes,
        }
    }
}

/// The `crc32c=` and `md5=` values of `x-goog-hash` headers (base64 of the
/// big-endian CRC, base64 of the MD5 digest), decoded.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(super) struct GoogHashes {
    pub(super) md5: Option<Vec<u8>>,
    pub(super) crc32c: Option<u32>,
}

/// Parses every `x-goog-hash` header value (a header may repeat, or carry
/// both values separated by a comma).
pub(super) fn parse_goog_hash<'a>(values: impl IntoIterator<Item = &'a str>) -> GoogHashes {
    let engine = base64::engine::general_purpose::STANDARD;
    let mut out = GoogHashes::default();
    for value in values {
        for part in value.split(',') {
            let part = part.trim();
            if let Some(raw) = part.strip_prefix("md5=") {
                out.md5 = engine.decode(raw).ok();
            } else if let Some(raw) = part.strip_prefix("crc32c=")
                && let Ok(bytes) = engine.decode(raw)
                && let Ok(array) = <[u8; 4]>::try_from(bytes.as_slice())
            {
                out.crc32c = Some(u32::from_be_bytes(array));
            }
        }
    }
    out
}

/// `20261205T204500Z`: a snapshot version.
pub(super) fn version_stamp(now: OffsetDateTime) -> String {
    format!(
        "{:04}{:02}{:02}T{:02}{:02}{:02}Z",
        now.year(),
        u8::from(now.month()),
        now.day(),
        now.hour(),
        now.minute(),
        now.second()
    )
}

/// `2026-12-05T20:45:00Z`.
pub(super) fn rfc3339(now: OffsetDateTime) -> String {
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z",
        now.year(),
        u8::from(now.month()),
        now.day(),
        now.hour(),
        now.minute(),
        now.second()
    )
}

pub(super) fn now_rfc3339() -> String {
    rfc3339(OffsetDateTime::now_utc())
}

/// `2026-12-05`.
pub(super) fn date_string(date: Date) -> String {
    format!(
        "{:04}-{:02}-{:02}",
        date.year(),
        u8::from(date.month()),
        date.day()
    )
}

/// Parses `2026-12-05`.
pub(super) fn parse_date(raw: &str) -> Option<Date> {
    let mut parts = raw.trim().split('-');
    let year = parts.next()?.parse::<i32>().ok()?;
    let month = Month::try_from(parts.next()?.parse::<u8>().ok()?).ok()?;
    let day = parts.next()?.parse::<u8>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Date::from_calendar_date(year, month, day).ok()
}

static COUNTER: AtomicU64 = AtomicU64::new(0);

/// A name that is unique within this process and, with the pid and clock,
/// across restarts: staging directories and temporary files.
pub(super) fn unique_name(prefix: &str) -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    format!(
        "{prefix}-{}-{nanos:x}-{}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    )
}

/// Writes `bytes` to `path` through a temporary file and a rename, so a
/// reader never sees half a file.
pub(super) fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let tmp: PathBuf = path.with_file_name(unique_name(".tmp"));
    let mut file = std::fs::File::create(&tmp)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    drop(file);
    match std::fs::rename(&tmp, path) {
        Ok(()) => Ok(()),
        Err(error) => {
            let _ = std::fs::remove_file(&tmp);
            Err(error)
        }
    }
}

/// Cuts a string to at most `max` characters, on a character boundary.
pub(super) fn truncate_chars(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((index, _)) => text[..index].to_owned(),
        None => text.to_owned(),
    }
}

/// A scratch directory for tests, removed on drop.
#[cfg(test)]
pub(super) struct TestDir(pub(super) PathBuf);

#[cfg(test)]
impl TestDir {
    pub(super) fn new() -> Self {
        let path = std::env::temp_dir().join(unique_name("vulndb-test"));
        std::fs::create_dir_all(&path).expect("create test dir");
        Self(path)
    }
}

#[cfg(test)]
impl Drop for TestDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crc32c_check_value() {
        let mut crc = Crc32c::new();
        crc.update(b"123456789");
        assert_eq!(crc.finish(), 0xE306_9283);
        let mut split = Crc32c::new();
        split.update(b"1234");
        split.update(b"56789");
        assert_eq!(split.finish(), 0xE306_9283);
    }

    #[test]
    fn digests_of_a_stream() {
        let mut digests = Digests::new();
        digests.update(b"abc");
        let digest = digests.finish();
        assert_eq!(
            digest.sha256,
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(hex::encode(&digest.md5), "900150983cd24fb0d6963f7d28e17f72");
        assert_eq!(digest.bytes, 3);
    }

    #[test]
    fn goog_hash_headers() {
        // From a real response for crates.io/all.zip.
        let hashes = parse_goog_hash(["crc32c=qG1rFQ==", "md5=cUOx1ncZZBQizxamCtyQ3g=="]);
        assert_eq!(hashes.crc32c, Some(0xA86D_6B15));
        assert_eq!(
            hex::encode(hashes.md5.expect("md5")),
            "7143b1d67719641422cf16a60adc90de"
        );
        let combined = parse_goog_hash(["crc32c=qG1rFQ==,md5=cUOx1ncZZBQizxamCtyQ3g=="]);
        assert_eq!(combined.crc32c, Some(0xA86D_6B15));
        assert_eq!(parse_goog_hash(["garbage"]), GoogHashes::default());
    }

    #[test]
    fn dates_and_stamps() {
        let date = parse_date("2026-12-05").expect("date");
        assert_eq!(date_string(date), "2026-12-05");
        assert!(parse_date("2026-13-05").is_none());
        assert!(parse_date("2026-12").is_none());
        assert_eq!(
            version_stamp(date.midnight().assume_utc()),
            "20261205T000000Z"
        );
        assert_eq!(
            rfc3339(date.midnight().assume_utc()),
            "2026-12-05T00:00:00Z"
        );
    }

    #[test]
    fn truncation_respects_characters() {
        assert_eq!(truncate_chars("héllo", 2), "hé");
        assert_eq!(truncate_chars("hi", 10), "hi");
    }

    #[test]
    fn atomic_write_replaces() {
        let dir = TestDir::new();
        let path = dir.0.join("f");
        write_atomic(&path, b"one").expect("write");
        write_atomic(&path, b"two").expect("rewrite");
        assert_eq!(std::fs::read(&path).expect("read"), b"two");
    }
}
