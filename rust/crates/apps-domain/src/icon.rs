//! An app's icon: a Lucide name, a logo URL, or an image the app ships in its
//! bundle (`"icon": "icon.svg"` in `weldapp.json`).
//!
//! A bundle image is checked when the version is uploaded (it must be in the
//! upload, small, and what its extension says), and the app's `icon` column
//! then holds the URL the bundle host serves it at:
//! `/public/user-apps/<code>/_icon/<version id>`. A version's files never
//! change, so that URL can be cached for good, and a new version gives a new
//! URL.

use std::sync::LazyLock;

use regex::Regex;
use serde_json::Value;

/// The bundle host's path segment for icons, beside a bundle's own files.
pub const ICON_SEGMENT: &str = "_icon";

/// The largest icon image an upload may carry.
pub const MAX_BUNDLE_ICON_BYTES: usize = 512 * 1024;

/// A relative path of safe segments ending in an image extension, matched
/// against the lowercased path (the workspace builds `regex` without Unicode
/// case folding, so `(?i)` isn't available). A segment never starts with a
/// dot, so `.` and `..` can't occur.
static BUNDLE_ICON_PATH: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(?:[a-z0-9_-][a-z0-9._-]*/)*[a-z0-9_-][a-z0-9._-]*\.(?:png|jpe?g|webp|svg)$")
        .expect("a valid pattern")
});

/// The bundle path `icon` names, when it names an image in the bundle rather
/// than a Lucide icon or a URL.
#[must_use]
pub fn bundle_icon_path(icon: &str) -> Option<&str> {
    let path = icon.trim();
    (path.len() <= 255 && BUNDLE_ICON_PATH.is_match(&path.to_ascii_lowercase())).then_some(path)
}

/// The content type of a bundle icon, by its extension.
#[must_use]
pub fn bundle_icon_content_type(path: &str) -> &'static str {
    let extension = path
        .rsplit('.')
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    match extension.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        _ => "image/svg+xml",
    }
}

/// Where the bundle host serves the icon of `version_id`.
#[must_use]
pub fn bundle_icon_url(code: &str, version_id: &str) -> String {
    format!("/public/user-apps/{code}/{ICON_SEGMENT}/{version_id}")
}

/// Why an upload's file can't be the app's icon. The caller words the
/// message, so the API can translate it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BundleIconProblem {
    /// Larger than [`MAX_BUNDLE_ICON_BYTES`].
    TooLarge,
    /// Not the kind of image its extension says.
    WrongKind,
}

/// Why `bytes` can't be the icon at `path`, if it can't.
#[must_use]
pub fn bundle_icon_problem(path: &str, bytes: &[u8]) -> Option<BundleIconProblem> {
    if bytes.len() > MAX_BUNDLE_ICON_BYTES {
        return Some(BundleIconProblem::TooLarge);
    }
    let matches = match bundle_icon_content_type(path) {
        "image/png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "image/jpeg" => bytes.starts_with(b"\xff\xd8\xff"),
        "image/webp" => bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP",
        _ => std::str::from_utf8(bytes).is_ok_and(|text| text.contains("<svg")),
    };
    (!matches).then_some(BundleIconProblem::WrongKind)
}

/// What a published version's manifest puts in the app's `icon` column: the
/// served URL of a bundle image, the Lucide name or logo URL as given, or
/// nothing (the column keeps its value) when the manifest has no icon.
#[must_use]
pub fn icon_column(manifest: &Value, version_id: &str) -> Option<String> {
    let icon = manifest
        .get("icon")
        .and_then(Value::as_str)
        .filter(|icon| !icon.is_empty())?;
    if bundle_icon_path(icon).is_some() {
        let code = manifest.get("code").and_then(Value::as_str)?;
        return Some(bundle_icon_url(code, version_id));
    }
    Some(icon.to_owned())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn bundle_paths_are_relative_image_files() {
        for path in [
            "icon.svg",
            "assets/Icon-512.PNG",
            "img/app.icon.webp",
            "a_b/c.jpeg",
        ] {
            assert_eq!(bundle_icon_path(path), Some(path), "{path}");
        }
        for icon in [
            "Dumbbell",
            "icon",
            "/icon.svg",
            "./icon.svg",
            "../icon.svg",
            "a/../icon.svg",
            ".hidden.svg",
            "https://example.com/icon.svg",
            "data:image/svg+xml,<svg/>",
            "icon.gif",
            "icon.svg.html",
            "a//icon.svg",
        ] {
            assert_eq!(bundle_icon_path(icon), None, "{icon}");
        }
        assert_eq!(bundle_icon_path(&format!("{}.png", "a".repeat(252))), None);
    }

    #[test]
    fn an_icon_must_be_the_image_its_extension_says() {
        assert_eq!(bundle_icon_problem("i.png", b"\x89PNG\r\n\x1a\nrest"), None);
        assert_eq!(bundle_icon_problem("i.jpg", b"\xff\xd8\xff\xe0"), None);
        assert_eq!(bundle_icon_problem("i.webp", b"RIFF\0\0\0\0WEBPVP8 "), None);
        assert_eq!(
            bundle_icon_problem(
                "i.svg",
                br#"<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>"#
            ),
            None
        );
        assert!(bundle_icon_problem("i.png", b"<svg/>").is_some());
        assert!(bundle_icon_problem("i.svg", b"\x89PNG\r\n\x1a\n").is_some());
        assert!(bundle_icon_problem("i.svg", &vec![b' '; MAX_BUNDLE_ICON_BYTES + 1]).is_some());
    }

    #[test]
    fn the_column_holds_the_served_url_of_a_bundle_image() {
        let manifest = json!({ "code": "weldcoach", "icon": "icon.svg" });
        assert_eq!(
            icon_column(&manifest, "uav_1").as_deref(),
            Some("/public/user-apps/weldcoach/_icon/uav_1")
        );
        let named = json!({ "code": "weldcoach", "icon": "Dumbbell" });
        assert_eq!(icon_column(&named, "uav_1").as_deref(), Some("Dumbbell"));
        assert_eq!(icon_column(&json!({ "code": "weldcoach" }), "uav_1"), None);
        assert_eq!(
            icon_column(&json!({ "code": "x", "icon": "" }), "uav_1"),
            None
        );
    }
}
