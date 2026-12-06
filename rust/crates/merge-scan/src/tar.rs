//! A minimal tar writer (POSIX ustar, with a PAX header for paths longer
//! than ustar holds), for the snapshots the server packs itself: Bitbucket's
//! shallow fetch re-packed as it streams, and a manifests-only scan's few
//! files. Regular files only: no links, no devices, mode 0644.
//!
//! A stream is, per file: [`file_header`], the file's bytes, then
//! [`padding`] zero bytes; and [`END`] once at the end.

/// The end-of-archive marker: two zero blocks.
pub const END: [u8; 1024] = [0; 1024];

const BLOCK: usize = 512;

/// The zero bytes that follow a file of `size` bytes, to the block boundary.
pub fn padding(size: u64) -> usize {
    let rest = usize::try_from(size % BLOCK as u64).unwrap_or(0);
    if rest == 0 { 0 } else { BLOCK - rest }
}

/// The header block(s) of a regular file at `path` (relative,
/// `/`-separated) of `size` bytes. A path that doesn't fit ustar's
/// 100-byte name field gets a PAX extended header first.
pub fn file_header(path: &str, size: u64) -> Vec<u8> {
    let path = path.trim_start_matches('/');
    let mut out = Vec::with_capacity(BLOCK * 3);
    let name = if path.len() <= 100 {
        path.to_owned()
    } else {
        let record = pax_record("path", path);
        let record_len = u64::try_from(record.len()).unwrap_or(u64::MAX);
        out.extend_from_slice(&header_block("././@PaxHeader", record_len, b'x'));
        out.extend_from_slice(&record);
        out.resize(out.len() + padding(record_len), 0);
        // The ustar name is a truncated fallback for readers without PAX.
        truncate_utf8(path, 100).to_owned()
    };
    out.extend_from_slice(&header_block(&name, size, b'0'));
    out
}

/// A whole file: header, bytes and padding (for small files built in memory).
pub fn file_entry(path: &str, bytes: &[u8]) -> Vec<u8> {
    let size = u64::try_from(bytes.len()).unwrap_or(u64::MAX);
    let mut out = file_header(path, size);
    out.extend_from_slice(bytes);
    out.resize(out.len() + padding(size), 0);
    out
}

/// `"<len> path=<value>\n"`, where `<len>` counts itself.
fn pax_record(key: &str, value: &str) -> Vec<u8> {
    let body = format!(" {key}={value}\n");
    let mut len = body.len() + 1;
    loop {
        let candidate = len.to_string().len() + body.len();
        if candidate == len {
            break;
        }
        len = candidate;
    }
    format!("{len}{body}").into_bytes()
}

fn header_block(name: &str, size: u64, kind: u8) -> [u8; BLOCK] {
    let mut block = [0u8; BLOCK];
    let name = truncate_utf8(name, 100).as_bytes();
    block[..name.len()].copy_from_slice(name);
    write_octal(&mut block[100..108], 0o644);
    write_octal(&mut block[108..116], 1000);
    write_octal(&mut block[116..124], 1000);
    write_octal(&mut block[124..136], size);
    write_octal(&mut block[136..148], 0);
    block[148..156].copy_from_slice(b"        ");
    block[156] = kind;
    block[257..263].copy_from_slice(b"ustar\0");
    block[263..265].copy_from_slice(b"00");
    let sum: u32 = block.iter().map(|byte| u32::from(*byte)).sum();
    write_octal(&mut block[148..155], u64::from(sum));
    block[155] = b' ';
    block
}

/// `value` in octal, zero-padded, NUL-terminated, filling `field`.
fn write_octal(field: &mut [u8], value: u64) {
    let digits = field.len() - 1;
    let text = format!("{value:0digits$o}");
    let text = &text.as_bytes()[text.len().saturating_sub(digits)..];
    field[..digits].copy_from_slice(text);
    field[digits] = 0;
}

fn truncate_utf8(text: &str, max: usize) -> &str {
    if text.len() <= max {
        return text;
    }
    let mut end = max;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

#[cfg(test)]
mod tests {
    use super::*;

    fn checksum_ok(block: &[u8]) -> bool {
        let stored = std::str::from_utf8(&block[148..154]).expect("ascii");
        let stored = u32::from_str_radix(stored.trim_matches(['\0', ' ']), 8).expect("octal");
        let sum: u32 = block
            .iter()
            .enumerate()
            .map(|(i, byte)| {
                if (148..156).contains(&i) {
                    u32::from(b' ')
                } else {
                    u32::from(*byte)
                }
            })
            .sum();
        sum == stored
    }

    #[test]
    fn a_short_path_is_one_ustar_block() {
        let entry = file_entry("package-lock.json", b"{}");
        assert_eq!(entry.len(), 1024);
        assert_eq!(&entry[..17], b"package-lock.json");
        assert_eq!(entry[156], b'0');
        assert_eq!(&entry[257..262], b"ustar");
        assert!(checksum_ok(&entry[..512]));
        assert_eq!(&entry[512..514], b"{}");
        assert!(entry[514..].iter().all(|byte| *byte == 0));
    }

    #[test]
    fn a_long_path_gets_a_pax_header() {
        let path = format!("{}/Cargo.lock", "a".repeat(150));
        let header = file_header(&path, 3);
        assert_eq!(header[156], b'x');
        assert!(checksum_ok(&header[..512]));
        let record = std::str::from_utf8(&header[512..1024]).expect("utf8");
        let record = record.trim_end_matches('\0');
        let (len, rest) = record.split_once(' ').expect("record");
        assert_eq!(len.parse::<usize>().expect("len"), record.len());
        assert_eq!(rest, format!("path={path}\n"));
        assert_eq!(header.len(), 1536);
        assert_eq!(header[1024 + 156], b'0');
    }

    #[test]
    fn padding_rounds_to_the_block() {
        assert_eq!(padding(0), 0);
        assert_eq!(padding(1), 511);
        assert_eq!(padding(512), 0);
        assert_eq!(padding(513), 511);
    }
}
