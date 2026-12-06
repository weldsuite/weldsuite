//! The diff stubs for the secret scan of what a push or pull request adds.
//!
//! Betterleaks has no diff parser (`stdin` scans removed lines too, with the
//! stream's own line numbers), so each changed file's added lines are written
//! into a stub at their line numbers in the new file, blank lines elsewhere,
//! and `betterleaks dir` runs on the stubs: a hit's file and line are the
//! real ones.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use weldsuite_merge_scan::paths;

/// A stub never goes past this line (a diff that adds line 50,000,000 is
/// not source code).
const MAX_STUB_LINES: usize = 2_000_000;
/// The most stub bytes written for one diff.
const MAX_STUB_BYTES: usize = 256 * 1024 * 1024;

/// What was written.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Stubs {
    pub files: u64,
}

/// Added lines per file: line number (1-based, in the new file) to text.
type Added = BTreeMap<String, BTreeMap<usize, String>>;

/// The added lines of a unified diff (git's or a plain one). Hunks are
/// followed by their own line counts, so a `+++` line is a header only
/// between hunks.
fn parse(diff: &str) -> Added {
    let mut files: Added = BTreeMap::new();
    let mut current: Option<String> = None;
    let mut line_no = 0usize;
    let (mut old_left, mut new_left) = (0usize, 0usize);
    for line in diff.split('\n') {
        let line = line.strip_suffix('\r').unwrap_or(line);
        if old_left > 0 || new_left > 0 {
            match line.chars().next() {
                Some('+') => {
                    if let Some(path) = &current {
                        files
                            .entry(path.clone())
                            .or_default()
                            .insert(line_no, line[1..].to_owned());
                    }
                    line_no += 1;
                    new_left = new_left.saturating_sub(1);
                    continue;
                }
                Some(' ') => {
                    line_no += 1;
                    old_left = old_left.saturating_sub(1);
                    new_left = new_left.saturating_sub(1);
                    continue;
                }
                Some('-') => {
                    old_left = old_left.saturating_sub(1);
                    continue;
                }
                Some('\\') => continue,
                _ => {
                    old_left = 0;
                    new_left = 0;
                }
            }
        }
        if line.starts_with("diff ") {
            current = None;
        } else if let Some(rest) = line.strip_prefix("+++ ") {
            current = new_path(rest);
        } else if line.starts_with("@@")
            && let Some((start, old, new)) = hunk(line)
        {
            line_no = start;
            old_left = old;
            new_left = new;
        }
    }
    files
}

/// `+++ b/path` (maybe quoted, maybe with a tab and a timestamp): the path in
/// the new tree, `None` for a deletion.
fn new_path(raw: &str) -> Option<String> {
    let raw = raw.split('\t').next().unwrap_or(raw).trim();
    if raw == "/dev/null" {
        return None;
    }
    let unquoted = raw
        .strip_prefix('"')
        .and_then(|r| r.strip_suffix('"'))
        .unwrap_or(raw);
    let path = unquoted.strip_prefix("b/").unwrap_or(unquoted);
    paths::normalise(path)
}

/// A hunk header `@@ -a,b +c,d @@`: the new file's first line, and how many
/// old and new lines the hunk has (1 when the count is left out).
fn hunk(header: &str) -> Option<(usize, usize, usize)> {
    let mut parts = header.split_whitespace();
    let old = parts.find(|p| p.starts_with('-'))?;
    let new = parts.next().filter(|p| p.starts_with('+'))?;
    let count = |raw: &str| -> Option<(usize, usize)> {
        let mut it = raw[1..].split(',');
        let start = it.next()?.parse().ok()?;
        let n = it.next().map_or(Some(1), |n| n.parse().ok())?;
        Some((start, n))
    };
    let (_, old_n) = count(old)?;
    let (start, new_n) = count(new)?;
    Some((start, old_n, new_n))
}

/// Writes the stubs for `diff` under `dest` (recreated).
pub(crate) fn write_stubs(diff: &str, dest: &Path) -> std::io::Result<Stubs> {
    let _ = fs::remove_dir_all(dest);
    fs::create_dir_all(dest)?;
    let mut files = 0u64;
    let mut written = 0usize;
    for (path, added) in parse(diff) {
        let Some(&last) = added.keys().next_back() else {
            continue;
        };
        if last > MAX_STUB_LINES {
            continue;
        }
        let mut stub = String::new();
        for n in 1..=last {
            if let Some(text) = added.get(&n) {
                stub.push_str(text);
            }
            stub.push('\n');
        }
        written += stub.len();
        if written > MAX_STUB_BYTES {
            break;
        }
        let target = dest.join(&path);
        if let Some(parent) = target.parent() {
            // A path that is a file in one place and a folder in another
            // can't both exist: the later one is skipped.
            if fs::create_dir_all(parent).is_err() {
                continue;
            }
        }
        if fs::write(&target, stub).is_ok() {
            files += 1;
        }
    }
    Ok(Stubs { files })
}

#[cfg(test)]
mod tests {
    use super::*;

    const DIFF: &str = "\
diff --git a/src/config.js b/src/config.js
index 111..222 100644
--- a/src/config.js
+++ b/src/config.js
@@ -1,3 +1,4 @@
 // settings
-old = 1;
+const a = 1;
+const key = 'ABC';
 module.exports = {};
@@ -10,2 +12,3 @@ function x() {
 context
+  added = true;
 tail
diff --git a/gone.js b/gone.js
deleted file mode 100644
--- a/gone.js
+++ /dev/null
@@ -1,2 +0,0 @@
-x
-y
diff --git a/new/file.txt b/new/file.txt
new file mode 100644
--- /dev/null
+++ b/new/file.txt
@@ -0,0 +1,2 @@
+first
+second
\\ No newline at end of file
";

    #[test]
    fn collects_added_lines_at_their_new_line_numbers() {
        let added = parse(DIFF);
        assert_eq!(added.len(), 2, "deletions give nothing");
        let config = &added["src/config.js"];
        assert_eq!(config[&2], "const a = 1;");
        assert_eq!(config[&3], "const key = 'ABC';");
        assert_eq!(config[&13], "  added = true;");
        assert_eq!(config.len(), 3);
        let new = &added["new/file.txt"];
        assert_eq!((new[&1].as_str(), new[&2].as_str()), ("first", "second"));
    }

    #[test]
    fn stubs_keep_line_numbers_with_blank_lines_elsewhere() {
        let dir = std::env::temp_dir().join(format!("scanner-diff-{}", std::process::id()));
        let stubs = write_stubs(DIFF, &dir).expect("stubs");
        assert_eq!(stubs.files, 2);
        let text = fs::read_to_string(dir.join("src/config.js")).expect("stub");
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines.len(), 13);
        assert_eq!(lines[0], "");
        assert_eq!(lines[1], "const a = 1;");
        assert_eq!(lines[2], "const key = 'ABC';");
        assert_eq!(lines[12], "  added = true;");
        assert!(!dir.join("gone.js").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn odd_paths_and_headers_are_survived() {
        let diff = "+++ b/../escape.js\n@@ -0,0 +1 @@\n+x\n+++ \"b/a b.js\"\n@@ -0,0 +1 @@\n+y\n@@ nonsense\n";
        let added = parse(diff);
        assert!(!added.contains_key("../escape.js"));
        assert_eq!(added["a b.js"][&1], "y");
        assert_eq!(hunk("@@ -1 +7 @@"), Some((7, 1, 1)));
        assert_eq!(hunk("@@ -0,0 +1,2 @@ fn x()"), Some((1, 0, 2)));
    }
}
