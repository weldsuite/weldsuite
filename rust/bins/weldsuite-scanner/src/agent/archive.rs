//! Extracting an uploaded snapshot, as hostile input.
//!
//! The archive is a file on disk (it was streamed there under the archive
//! cap); this reads it entry by entry and writes only regular files and
//! folders under the destination, itself:
//!
//! - an entry whose path is absolute, holds `..` or a NUL is refused (422);
//! - links, devices, FIFOs and anything but files and folders are skipped,
//!   not created: nothing in the snapshot can point outside it;
//! - more files than the file cap, more bytes than the extracted cap, or a
//!   stream much longer than its entries explain is 413;
//! - an archive that expands more than [`MAX_EXPANSION_RATIO`] times (above a
//!   floor) is a zip bomb (422);
//! - a single top-level folder is stripped (GitHub's and GitLab's archives
//!   wrap the tree in `<owner>-<repo>-<sha>/`).
//!
//! Files get mode 0644, folders 0755: no setuid, no execute bits.

use std::fs::{self, File, OpenOptions};
use std::io::{self, BufReader, Read, Write};
use std::path::{Component, Path, PathBuf};

use weldsuite_merge_scan::ArchiveFormat;

/// An archive may expand to at most this many times its own size.
pub(crate) const MAX_EXPANSION_RATIO: u64 = 250;
/// ... but anything up to this is never called a bomb.
pub(crate) const DEFAULT_RATIO_FLOOR: u64 = 16 * 1024 * 1024;
/// The longest entry path kept.
const MAX_ENTRY_PATH: usize = 4096;

/// The snapshot caps (`SCANNER_MAX_*`).
#[derive(Debug, Clone, Copy)]
pub(crate) struct Caps {
    pub archive_bytes: u64,
    pub extracted_bytes: u64,
    pub files: u64,
    pub ratio_floor: u64,
}

/// What was extracted.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Extracted {
    pub files: u64,
    pub bytes: u64,
    /// Links, devices and the like that were left out.
    pub skipped: u64,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum ExtractError {
    /// Over a cap: 413.
    TooLarge(String),
    /// Not a usable archive: 422.
    Broken(String),
    /// The pod's own disk: 500.
    Io(String),
}

impl ExtractError {
    pub(crate) fn message(&self) -> &str {
        match self {
            Self::TooLarge(m) | Self::Broken(m) | Self::Io(m) => m,
        }
    }
}

fn io_error(error: &io::Error) -> ExtractError {
    ExtractError::Io(format!("writing the snapshot failed: {}", error.kind()))
}

/// A path inside the snapshot from an entry name: `None` for one that
/// escapes it, an empty name (the archive's root entry) is `Ok(None)`.
fn entry_path(raw: &[u8]) -> Result<Option<PathBuf>, ExtractError> {
    let text = std::str::from_utf8(raw)
        .map_err(|_| ExtractError::Broken("an entry name is not UTF-8".to_owned()))?;
    if text.len() > MAX_ENTRY_PATH || text.contains('\0') {
        return Err(ExtractError::Broken("an entry name is invalid".to_owned()));
    }
    let text = text.replace('\\', "/");
    if text.starts_with('/') {
        return Err(ExtractError::Broken(
            "an entry has an absolute path".to_owned(),
        ));
    }
    let mut out = PathBuf::new();
    for segment in text.split('/') {
        match segment {
            "" | "." => {}
            ".." => {
                return Err(ExtractError::Broken(
                    "an entry leaves the snapshot (..)".to_owned(),
                ));
            }
            other => {
                // A drive or UNC prefix on a host that has them.
                if Path::new(other)
                    .components()
                    .any(|c| matches!(c, Component::Prefix(_) | Component::RootDir))
                {
                    return Err(ExtractError::Broken(
                        "an entry has an absolute path".to_owned(),
                    ));
                }
                out.push(other);
            }
        }
    }
    Ok((!out.as_os_str().is_empty()).then_some(out))
}

/// Counts what is written and refuses past the caps.
struct Budget {
    caps: Caps,
    archive_len: u64,
    files: u64,
    bytes: u64,
    skipped: u64,
}

impl Budget {
    fn ratio_limit(&self) -> u64 {
        self.caps
            .ratio_floor
            .max(self.archive_len.saturating_mul(MAX_EXPANSION_RATIO))
    }

    fn add_file(&mut self) -> Result<(), ExtractError> {
        self.files += 1;
        if self.files > self.caps.files {
            return Err(ExtractError::TooLarge(format!(
                "the snapshot has more than {} files",
                self.caps.files
            )));
        }
        Ok(())
    }

    /// Room left for file bytes (one more than the cap, so crossing it shows).
    fn room(&self) -> u64 {
        self.caps
            .extracted_bytes
            .saturating_sub(self.bytes)
            .min(self.ratio_limit().saturating_sub(self.bytes))
    }

    /// A file whose header already says it will not fit: over the hard cap
    /// is too large, over the ratio is a bomb.
    fn check_declared(&self, size: u64) -> Result<(), ExtractError> {
        if size > self.caps.extracted_bytes.saturating_sub(self.bytes) {
            return Err(ExtractError::TooLarge(
                "a file is larger than the snapshot may extract to".to_owned(),
            ));
        }
        if size > self.ratio_limit().saturating_sub(self.bytes) {
            return Err(ExtractError::Broken(
                "the archive expands far more than an archive of source code does".to_owned(),
            ));
        }
        Ok(())
    }

    fn check_bytes(&self) -> Result<(), ExtractError> {
        if self.bytes > self.caps.extracted_bytes {
            return Err(ExtractError::TooLarge(format!(
                "the snapshot extracts to more than {} bytes",
                self.caps.extracted_bytes
            )));
        }
        if self.bytes > self.ratio_limit() {
            return Err(ExtractError::Broken(
                "the archive expands far more than an archive of source code does".to_owned(),
            ));
        }
        Ok(())
    }
}

/// Copies at most the budget's room from `reader` into a new file at `path`.
fn write_file(reader: &mut dyn Read, path: &Path, budget: &mut Budget) -> Result<(), ExtractError> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|_| {
            ExtractError::Broken("an entry conflicts with another (file and folder)".to_owned())
        })?;
    }
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o644);
    }
    let mut file = options.open(path).map_err(|error| {
        if path.is_dir() {
            ExtractError::Broken("an entry conflicts with another (file and folder)".to_owned())
        } else {
            io_error(&error)
        }
    })?;
    // One byte past the room: reading it proves the cap was crossed.
    let room = budget.room();
    let mut limited = reader.take(room.saturating_add(1));
    let copied = io::copy(&mut limited, &mut file).map_err(|error| match error.kind() {
        io::ErrorKind::InvalidData | io::ErrorKind::UnexpectedEof => {
            ExtractError::Broken("the archive is corrupt".to_owned())
        }
        _ => io_error(&error),
    })?;
    file.flush().map_err(|error| io_error(&error))?;
    budget.bytes += copied;
    budget.check_bytes()
}

fn make_dir(path: &Path) -> Result<(), ExtractError> {
    fs::create_dir_all(path).map_err(|_| {
        ExtractError::Broken("an entry conflicts with another (file and folder)".to_owned())
    })
}

/// A reader that fails past `limit` bytes: bounds the decompressed stream,
/// headers and padding included.
struct Limited<R> {
    inner: R,
    left: u64,
}

impl<R: Read> Read for Limited<R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.left == 0 {
            // Distinguish a clean end from more data.
            let mut probe = [0u8; 1];
            return match self.inner.read(&mut probe)? {
                0 => Ok(0),
                _ => Err(io::Error::other(
                    "the archive stream is far longer than its entries",
                )),
            };
        }
        let max = usize::try_from(self.left)
            .unwrap_or(usize::MAX)
            .min(buf.len());
        let n = self.inner.read(&mut buf[..max])?;
        self.left -= n as u64;
        Ok(n)
    }
}

fn extract_tar<R: Read>(reader: R, dest: &Path, budget: &mut Budget) -> Result<(), ExtractError> {
    // Headers, padding and PAX records: allow 4 KiB an entry on top of the data.
    let stream_cap = budget
        .caps
        .extracted_bytes
        .saturating_add(budget.caps.files.saturating_mul(4096))
        .saturating_add(1024 * 1024);
    let mut archive = tar::Archive::new(Limited {
        inner: reader,
        left: stream_cap,
    });
    let entries = archive
        .entries()
        .map_err(|_| ExtractError::Broken("the archive is not a tar file".to_owned()))?;
    for entry in entries {
        let mut entry = entry.map_err(|error| {
            if error.to_string().contains("far longer") {
                ExtractError::TooLarge(
                    "the archive stream is far longer than its entries".to_owned(),
                )
            } else {
                ExtractError::Broken("the archive is corrupt".to_owned())
            }
        })?;
        let kind = entry.header().entry_type();
        let raw = entry.path_bytes().into_owned();
        if kind.is_dir() {
            if let Some(path) = entry_path(&raw)? {
                make_dir(&dest.join(path))?;
            }
        } else if kind.is_file() {
            let Some(path) = entry_path(&raw)? else {
                continue;
            };
            budget.add_file()?;
            budget.check_declared(entry.size())?;
            write_file(&mut entry, &dest.join(path), budget)?;
        } else if kind.is_pax_global_extensions()
            || kind.is_pax_local_extensions()
            || kind.is_gnu_longname()
            || kind.is_gnu_longlink()
        {
            // Metadata the reader applies to the next entry.
        } else {
            // Links, devices, FIFOs, sparse files: never created.
            entry_path(&raw)?;
            budget.skipped += 1;
        }
    }
    Ok(())
}

fn extract_zip(file: File, dest: &Path, budget: &mut Budget) -> Result<(), ExtractError> {
    let mut archive = zip::ZipArchive::new(BufReader::new(file))
        .map_err(|_| ExtractError::Broken("the archive is not a zip file".to_owned()))?;
    let entries = u64::try_from(archive.len()).unwrap_or(u64::MAX);
    if entries > budget.caps.files.saturating_mul(2) {
        return Err(ExtractError::TooLarge(format!(
            "the snapshot has more than {} entries",
            budget.caps.files.saturating_mul(2)
        )));
    }
    for index in 0..archive.len() {
        let mut entry = archive
            .by_index(index)
            .map_err(|_| ExtractError::Broken("a zip entry cannot be read".to_owned()))?;
        let raw = entry.name_raw().to_vec();
        let mode = entry.unix_mode().unwrap_or(0o100_644);
        let kind = mode & 0o170_000;
        if entry.is_dir() {
            if let Some(path) = entry_path(&raw)? {
                make_dir(&dest.join(path))?;
            }
        } else if kind == 0o100_000 || kind == 0 {
            let Some(path) = entry_path(&raw)? else {
                continue;
            };
            budget.add_file()?;
            budget.check_declared(entry.size())?;
            write_file(&mut entry, &dest.join(path), budget)?;
        } else {
            entry_path(&raw)?;
            budget.skipped += 1;
        }
    }
    Ok(())
}

/// Extracts `archive` into the new folder `dest` (which must not exist),
/// stripping a single top-level folder. On an error `dest` is removed.
pub(crate) fn extract(
    archive: &Path,
    format: ArchiveFormat,
    dest: &Path,
    caps: Caps,
) -> Result<Extracted, ExtractError> {
    let archive_len = fs::metadata(archive)
        .map_err(|error| io_error(&error))?
        .len();
    let staging = dest.with_extension("extracting");
    let _ = fs::remove_dir_all(&staging);
    fs::create_dir_all(&staging).map_err(|error| io_error(&error))?;
    let mut budget = Budget {
        caps,
        archive_len,
        files: 0,
        bytes: 0,
        skipped: 0,
    };
    let file = File::open(archive).map_err(|error| io_error(&error));
    let result = file.and_then(|file| match format {
        ArchiveFormat::TarGz => extract_tar(
            flate2::read::GzDecoder::new(BufReader::new(file)),
            &staging,
            &mut budget,
        ),
        ArchiveFormat::Tar => extract_tar(BufReader::new(file), &staging, &mut budget),
        ArchiveFormat::Zip => extract_zip(file, &staging, &mut budget),
    });
    if let Err(error) = result {
        let _ = fs::remove_dir_all(&staging);
        return Err(error);
    }
    let _ = fs::remove_dir_all(dest);
    let root = single_top_folder(&staging).unwrap_or_else(|| staging.clone());
    let moved = fs::rename(&root, dest);
    let _ = fs::remove_dir_all(&staging);
    moved.map_err(|error| io_error(&error))?;
    Ok(Extracted {
        files: budget.files,
        bytes: budget.bytes,
        skipped: budget.skipped,
    })
}

/// The one folder an extracted tree consists of, if it is exactly that.
fn single_top_folder(root: &Path) -> Option<PathBuf> {
    let mut entries = fs::read_dir(root).ok()?;
    let first = entries.next()?.ok()?;
    if entries.next().is_some() || !first.file_type().ok()?.is_dir() {
        return None;
    }
    Some(first.path())
}

#[cfg(test)]
mod tests {
    use weldsuite_merge_scan::tar as raw_tar;

    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("scanner-archive-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("dir");
        dir
    }

    fn caps() -> Caps {
        Caps {
            archive_bytes: 1 << 30,
            extracted_bytes: 1 << 20,
            files: 100,
            ratio_floor: 1 << 20,
        }
    }

    /// A tar of (path, bytes) written with the server's own writer, which
    /// does not validate names.
    fn tar_of(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut out = Vec::new();
        for (path, bytes) in entries {
            // The name goes in as written: no validation, `/etc/passwd` stays absolute.
            let mut header = tar::Header::new_ustar();
            let name = &mut header.as_old_mut().name;
            name[..path.len()].copy_from_slice(path.as_bytes());
            header.set_entry_type(tar::EntryType::Regular);
            header.set_size(bytes.len() as u64);
            header.set_mode(0o644);
            header.set_cksum();
            out.extend_from_slice(header.as_bytes());
            out.extend_from_slice(bytes);
            out.resize(out.len() + raw_tar::padding(bytes.len() as u64), 0);
        }
        out.extend_from_slice(&raw_tar::END);
        out
    }

    fn gz(bytes: &[u8]) -> Vec<u8> {
        let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        encoder.write_all(bytes).expect("gz");
        encoder.finish().expect("gz")
    }

    fn run(
        name: &str,
        format: ArchiveFormat,
        bytes: &[u8],
        caps: Caps,
    ) -> (Result<Extracted, ExtractError>, PathBuf) {
        let dir = temp(name);
        let archive = dir.join("snapshot");
        fs::write(&archive, bytes).expect("archive");
        let dest = dir.join("src");
        (extract(&archive, format, &dest, caps), dest)
    }

    #[test]
    fn strips_a_single_top_folder_and_counts() {
        let tar = tar_of(&[
            ("repo-abc/src/a.js", b"hello"),
            ("repo-abc/README.md", b"hi"),
        ]);
        let (result, dest) = run("strip", ArchiveFormat::TarGz, &gz(&tar), caps());
        let extracted = result.expect("extracted");
        assert_eq!((extracted.files, extracted.bytes), (2, 7));
        assert_eq!(fs::read(dest.join("src/a.js")).expect("file"), b"hello");
        assert!(dest.join("README.md").is_file());
        assert!(!dest.with_extension("extracting").exists());
    }

    #[test]
    fn keeps_several_top_level_entries() {
        let tar = tar_of(&[("a.txt", b"1"), ("dir/b.txt", b"2")]);
        let (result, dest) = run("flat", ArchiveFormat::Tar, &tar, caps());
        result.expect("extracted");
        assert!(dest.join("a.txt").is_file() && dest.join("dir/b.txt").is_file());
    }

    #[test]
    fn refuses_traversal_and_absolute_paths() {
        for bad in ["../evil", "a/../../evil", "/etc/passwd"] {
            let tar = tar_of(&[("ok/a.txt", b"1"), (bad, b"x")]);
            let (result, dest) = run("trav", ArchiveFormat::Tar, &tar, caps());
            assert!(matches!(result, Err(ExtractError::Broken(_))), "{bad}");
            assert!(!dest.exists(), "nothing is left behind");
        }
    }

    #[test]
    fn skips_links_and_devices() {
        let mut out = Vec::new();
        out.extend_from_slice(&raw_tar::file_entry("r/a.txt", b"1"));
        for (kind, name) in [
            (tar::EntryType::Symlink, "r/link"),
            (tar::EntryType::Char, "r/dev"),
            (tar::EntryType::Link, "r/hard"),
        ] {
            let mut header = tar::Header::new_gnu();
            header.set_entry_type(kind);
            header.set_size(0);
            header.set_mode(0o777);
            header.set_path(name).expect("path");
            if kind != tar::EntryType::Char {
                header.set_link_name("/etc/passwd").expect("link");
            }
            header.set_cksum();
            out.extend_from_slice(header.as_bytes());
        }
        out.extend_from_slice(&raw_tar::END);
        let (result, dest) = run("links", ArchiveFormat::Tar, &out, caps());
        let extracted = result.expect("extracted");
        assert_eq!((extracted.files, extracted.skipped), (1, 3));
        assert!(!dest.join("link").exists() && !dest.join("dev").exists());
    }

    #[test]
    fn caps_files_and_bytes() {
        let tar = tar_of(&[("a", b"1"), ("b", b"2"), ("c", b"3")]);
        let (result, _) = run(
            "files",
            ArchiveFormat::Tar,
            &tar,
            Caps { files: 2, ..caps() },
        );
        assert!(matches!(result, Err(ExtractError::TooLarge(_))));
        let big = vec![b'x'; 2048];
        let tar = tar_of(&[("a", &big), ("b", &big)]);
        let (result, _) = run(
            "bytes",
            ArchiveFormat::Tar,
            &tar,
            Caps {
                extracted_bytes: 3000,
                ..caps()
            },
        );
        assert!(matches!(result, Err(ExtractError::TooLarge(_))));
    }

    #[test]
    fn a_broken_archive_is_422_material() {
        let (result, _) = run(
            "broken",
            ArchiveFormat::TarGz,
            b"this is not gzip at all",
            caps(),
        );
        assert!(matches!(result, Err(ExtractError::Broken(_))), "{result:?}");
        let (result, _) = run("brokenzip", ArchiveFormat::Zip, b"PK nothing", caps());
        assert!(matches!(result, Err(ExtractError::Broken(_))), "{result:?}");
    }

    #[test]
    fn a_gzip_bomb_is_refused_by_ratio() {
        let zeros = vec![0u8; 8 * 1024 * 1024];
        let tar = tar_of(&[("r/zeros.bin", &zeros)]);
        let packed = gz(&tar);
        assert!(packed.len() < 64 * 1024);
        let limits = Caps {
            extracted_bytes: 1 << 30,
            ratio_floor: 1 << 20,
            ..caps()
        };
        let (result, dest) = run("bomb", ArchiveFormat::TarGz, &packed, limits);
        assert!(matches!(result, Err(ExtractError::Broken(_))), "{result:?}");
        assert!(!dest.exists());
    }

    fn zip_of(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut writer = zip::ZipWriter::new(io::Cursor::new(Vec::new()));
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for (path, bytes) in entries {
            writer.start_file(*path, options).expect("start");
            writer.write_all(bytes).expect("write");
        }
        writer.finish().expect("finish").into_inner()
    }

    #[test]
    fn zips_extract_strip_and_resist_bombs() {
        let zip = zip_of(&[("proj/src/a.js", b"hello"), ("proj/b.txt", b"x")]);
        let (result, dest) = run("zip", ArchiveFormat::Zip, &zip, caps());
        assert_eq!(result.expect("zip").files, 2);
        assert!(dest.join("src/a.js").is_file());
        let zeros = vec![0u8; 8 * 1024 * 1024];
        let bomb = zip_of(&[("zeros.bin", &zeros)]);
        let limits = Caps {
            extracted_bytes: 1 << 30,
            ratio_floor: 1 << 20,
            ..caps()
        };
        let (result, _) = run("zipbomb", ArchiveFormat::Zip, &bomb, limits);
        assert!(matches!(result, Err(ExtractError::Broken(_))), "{result:?}");
        let traversal = zip_of(&[("../evil", b"x")]);
        let (result, _) = run("ziptrav", ArchiveFormat::Zip, &traversal, caps());
        assert!(matches!(result, Err(ExtractError::Broken(_))), "{result:?}");
    }
}
