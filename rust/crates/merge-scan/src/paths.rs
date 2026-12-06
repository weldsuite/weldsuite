//! Paths inside a snapshot: normalising what a pod answers, telling test and
//! docs paths apart, and the policy's `ignore_paths` globs.

/// The longest path a finding keeps.
pub const MAX_PATH_LEN: usize = 1000;

/// Folders the code scan skips: vendored dependencies and git's own data.
pub const VENDORED_DIRS: [&str; 3] = ["node_modules", "vendor", ".git"];

/// A snapshot-relative path, normalised: backslashes become `/`, `./` and
/// leading `/` go, empty segments collapse, control characters are dropped.
/// `None` for a path that leaves the snapshot (`..`), is empty, or is longer
/// than [`MAX_PATH_LEN`].
pub fn normalise(raw: &str) -> Option<String> {
    let cleaned: String = raw
        .chars()
        .filter(|c| !c.is_control())
        .map(|c| if c == '\\' { '/' } else { c })
        .collect();
    let mut segments = Vec::new();
    for segment in cleaned.split('/') {
        match segment {
            "" | "." => {}
            ".." => return None,
            other => segments.push(other),
        }
    }
    let path = segments.join("/");
    (!path.is_empty() && path.len() <= MAX_PATH_LEN).then_some(path)
}

fn lower_segments(path: &str) -> Vec<String> {
    path.split('/').map(str::to_ascii_lowercase).collect()
}

/// A test-like path: under `test/`, `tests/`, `__tests__/`, `fixtures/`,
/// `testdata/` (any depth, also `spec/`, `__mocks__/`, `e2e/`), or a file
/// named `*.test.*`, `*.spec.*`, `*_test.*`.
pub fn is_test_like(path: &str) -> bool {
    let segments = lower_segments(path);
    let Some((file, dirs)) = segments.split_last() else {
        return false;
    };
    let test_dir = dirs.iter().any(|dir| {
        matches!(
            dir.as_str(),
            "test" | "tests" | "__tests__" | "fixtures" | "testdata" | "spec" | "__mocks__" | "e2e"
        )
    });
    test_dir
        || file.contains(".test.")
        || file.contains(".spec.")
        || file
            .rsplit_once('.')
            .is_some_and(|(stem, _)| stem.ends_with("_test"))
}

/// A docs path: a Markdown file (`*.md`, `*.mdx`, `*.markdown`, `*.rst`,
/// `*.adoc`) or anything under `docs/`, `doc/` or `documentation/`.
pub fn is_docs(path: &str) -> bool {
    let segments = lower_segments(path);
    let Some((file, dirs)) = segments.split_last() else {
        return false;
    };
    dirs.iter()
        .any(|dir| matches!(dir.as_str(), "docs" | "doc" | "documentation"))
        || [".md", ".mdx", ".markdown", ".rst", ".adoc"]
            .iter()
            .any(|ext| file.ends_with(ext))
}

/// Under a vendored folder ([`VENDORED_DIRS`]) at any depth.
pub fn is_vendored(path: &str) -> bool {
    path.split('/')
        .any(|segment| VENDORED_DIRS.contains(&segment))
}

/// A glob over a snapshot path: `*` any run of characters but `/`, `**` any
/// run of whole segments (also none), `?` one character but `/`. A pattern
/// without `/` matches the file name at any depth (`*.min.js`), as
/// `.gitignore` does; a trailing `/` matches a folder and everything under it.
pub fn glob_match(pattern: &str, path: &str) -> bool {
    let pattern = pattern.trim();
    if pattern.is_empty() {
        return false;
    }
    let (pattern, folder) = match pattern.strip_suffix('/') {
        Some(stripped) => (stripped, true),
        None => (pattern, false),
    };
    let pattern = pattern.trim_start_matches("./");
    let anchored = pattern.trim_start_matches('/');
    let full = if pattern.contains('/') {
        anchored.to_owned()
    } else {
        format!("**/{anchored}")
    };
    let full = if folder { format!("{full}/**") } else { full };
    let pattern_segments: Vec<&str> = full.split('/').collect();
    let path_segments: Vec<&str> = path.split('/').collect();
    match_segments(&pattern_segments, &path_segments)
        // `dir/**` also matches `dir` itself.
        || (folder && match_segments(&pattern_segments[..pattern_segments.len() - 1], &path_segments))
}

fn match_segments(pattern: &[&str], path: &[&str]) -> bool {
    wildcard(
        pattern,
        path,
        |item| *item == "**",
        |item, segment| match_segment(item.as_bytes(), segment.as_bytes()),
    )
}

fn match_segment(pattern: &[u8], text: &[u8]) -> bool {
    wildcard(
        pattern,
        text,
        |item| *item == b'*',
        |item, c| *item == b'?' || item == c,
    )
}

/// Wildcard matching without recursion: a star matches any run of items
/// (also none), every other pattern item exactly one. On a mismatch only the
/// last star takes one more item, which is enough (a later star can absorb
/// whatever an earlier one would have) and keeps a pattern of many stars at
/// pattern × text steps instead of exponential: the globs are the
/// workspace's own input.
fn wildcard<P, T>(
    pattern: &[P],
    text: &[T],
    is_star: impl Fn(&P) -> bool,
    one: impl Fn(&P, &T) -> bool,
) -> bool {
    let (mut p, mut t) = (0, 0);
    let mut star: Option<(usize, usize)> = None;
    while t < text.len() {
        if p < pattern.len() && is_star(&pattern[p]) {
            star = Some((p, t));
            p += 1;
        } else if p < pattern.len() && one(&pattern[p], &text[t]) {
            p += 1;
            t += 1;
        } else if let Some((star_p, star_t)) = star {
            p = star_p + 1;
            t = star_t + 1;
            star = Some((star_p, t));
        } else {
            return false;
        }
    }
    pattern[p..].iter().all(is_star)
}

/// Whether any of the policy's `ignore_paths` globs matches `path`.
pub fn ignored(globs: &[String], path: &str) -> bool {
    globs.iter().any(|glob| glob_match(glob, path))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalises_and_refuses_escapes() {
        assert_eq!(normalise("./src//main.rs").as_deref(), Some("src/main.rs"));
        assert_eq!(normalise("/abs/x").as_deref(), Some("abs/x"));
        assert_eq!(normalise("a\\b\\c.txt").as_deref(), Some("a/b/c.txt"));
        assert_eq!(normalise("a/\u{0}b").as_deref(), Some("a/b"));
        assert_eq!(normalise("../etc/passwd"), None);
        assert_eq!(normalise("a/../../b"), None);
        assert_eq!(normalise(""), None);
        assert_eq!(normalise(&"a".repeat(1001)), None);
    }

    #[test]
    fn tells_tests_and_docs_apart() {
        assert!(is_test_like("src/__tests__/a.ts"));
        assert!(is_test_like("pkg/testdata/key"));
        assert!(is_test_like("web/app.test.tsx"));
        assert!(is_test_like("server/handler_test.go"));
        assert!(is_test_like("a/fixtures/b.json"));
        assert!(!is_test_like("src/contest/main.rs"));
        assert!(!is_test_like("src/latest.rs"));
        assert!(is_docs("README.md"));
        assert!(is_docs("docs/guide/setup.txt"));
        assert!(!is_docs("src/doctor.rs"));
        assert!(is_vendored("web/node_modules/x/index.js"));
        assert!(!is_vendored("src/vendors.rs"));
    }

    #[test]
    fn globs() {
        assert!(glob_match("*.min.js", "public/js/app.min.js"));
        assert!(glob_match("docs/", "docs/a/b.md"));
        assert!(glob_match("docs/", "docs"));
        assert!(!glob_match("docs/", "src/docs.rs"));
        assert!(glob_match(
            "src/**/generated/*.ts",
            "src/a/b/generated/x.ts"
        ));
        assert!(glob_match("src/**/generated/*.ts", "src/generated/x.ts"));
        assert!(!glob_match("src/*.ts", "src/a/x.ts"));
        assert!(glob_match("/legacy/**", "legacy/a/b"));
        assert!(glob_match("file?.txt", "x/file1.txt"));
        assert!(!glob_match("", "anything"));
        assert!(glob_match("a/**/b/**/c", "a/x/b/y/z/c"));
        assert!(!glob_match("a/**/b/**/c", "a/x/c"));
        assert!(glob_match("**/x?z", "deep/er/xyz"));
        assert!(!glob_match("*.ts", "a.tsx"));
        assert!(glob_match("*a*b", "zzazzb"));
        assert!(ignored(&["vendor/".to_owned()], "vendor/a.go"));
        assert!(!ignored(&[], "a"));
    }

    #[test]
    fn many_stars_take_no_time() {
        // Recursive matching backtracks exponentially on these.
        let pattern = format!("{}b", "*a".repeat(60));
        let text = "a".repeat(200);
        assert!(!glob_match(&pattern, &text));
        let deep = format!("{}/z", "**/a".repeat(40));
        let path = ["a"; 300].join("/");
        assert!(!glob_match(&deep, &path));
    }
}
