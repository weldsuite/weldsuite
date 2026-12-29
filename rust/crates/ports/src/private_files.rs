//! Which object keys hold private files, and the store that keeps them out
//! of the public bucket (ADR EVT-015).
//!
//! The public bucket's objects open for anyone who has the URL. Several
//! modules write what a customer never published through their public store
//! all the same: inbound mail attachments, chat files, payslips. The key
//! says so ([`key_access`]), and everything else follows from the key:
//!
//! - [`SplitStore`] writes such a key to the private bucket, whichever
//!   module holds the store, and reads objects written before that from the
//!   public one;
//! - the file routes never serve it without a sign-in;
//! - [`map_file_links`] finds its links in a text, so a client that sends
//!   no credential with an image can be given a signed one.

use std::collections::BTreeMap;
use std::sync::Arc;

use crate::PortError;
use crate::files::{
    ByteRange, DynFileStore, FileStore, ListedObject, ObjectInfo, OpenedObject, PutOptions,
    RangedObject, Stored, StoredObject, is_safe_key,
};
use crate::multipart::MultipartStore;

/// Who may read an object by its key.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyAccess {
    /// Anyone with the URL: avatars, logos, product images, and any key no
    /// rule below names.
    Public,
    /// Signed-in members of the key's workspace.
    Members,
    /// Nobody by URL: a module's own route reads it after its own check.
    Server,
}

/// Roots whose objects only the server reads: raw replies to `WeldReach`
/// campaigns, task import payloads and number porting documents.
const SERVER_ROOTS: [&str; 3] = ["reach", "imports", "port-orders"];

/// Who may read the object at `key`.
pub fn key_access(key: &str) -> KeyAccess {
    let mut parts = key.split('/');
    let root = parts.next().unwrap_or_default();
    if SERVER_ROOTS.contains(&root) {
        return KeyAccess::Server;
    }
    if root != "workspaces" {
        return KeyAccess::Public;
    }
    // workspaces/<workspace>/<area>/…
    let rest: Vec<&str> = parts.skip(1).collect();
    match rest.as_slice() {
        // Payslips, payroll filings and expense receipts; uploads of the
        // public API, read when the message is sent; what a connector fetched
        // for an invoice or bill, which WeldBooks' own routes serve; meeting
        // recordings, played through WeldMeet's links.
        ["hr" | "connectors" | "meeting-recordings", ..] | ["mail", "uploads", ..] => {
            KeyAccess::Server
        }
        // The block editor's images, which it uploads as public.
        ["documents", "content", ..] => KeyAccess::Public,
        ["mail", "attachments", ..]
        | ["accounting", "inbox", ..]
        | ["chat", _, "files", ..]
        | ["photos" | "documents", ..] => KeyAccess::Members,
        _ => KeyAccess::Public,
    }
}

/// The public store as the modules hold it: a private key ([`key_access`])
/// is written to the private bucket and read from there first, then from the
/// public one, where it was before. Every other key is the public bucket's.
#[derive(Clone)]
pub struct SplitStore {
    private: Arc<dyn DynFileStore>,
    public: Arc<dyn DynFileStore>,
}

impl SplitStore {
    pub fn new(private: Arc<dyn DynFileStore>, public: Arc<dyn DynFileStore>) -> Self {
        Self { private, public }
    }

    /// The private bucket, when `key` is private.
    fn private_for(&self, key: &str) -> Option<&dyn DynFileStore> {
        (key_access(key) != KeyAccess::Public).then_some(&*self.private)
    }
}

impl std::fmt::Debug for SplitStore {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SplitStore").finish_non_exhaustive()
    }
}

impl FileStore for SplitStore {
    async fn put(
        &self,
        key: &str,
        bytes: Vec<u8>,
        options: &PutOptions,
    ) -> Result<Option<Stored>, PortError> {
        self.private_for(key)
            .unwrap_or(&*self.public)
            .put_boxed(key, bytes, options)
            .await
    }

    async fn get(&self, key: &str) -> Result<Option<StoredObject>, PortError> {
        if let Some(private) = self.private_for(key)
            && let Some(object) = private.get_boxed(key).await?
        {
            return Ok(Some(object));
        }
        self.public.get_boxed(key).await
    }

    async fn get_range(
        &self,
        key: &str,
        range: ByteRange,
    ) -> Result<Option<RangedObject>, PortError> {
        if let Some(private) = self.private_for(key)
            && let Some(object) = private.get_range_boxed(key, range).await?
        {
            return Ok(Some(object));
        }
        self.public.get_range_boxed(key, range).await
    }

    async fn open(
        &self,
        key: &str,
        range: Option<ByteRange>,
    ) -> Result<Option<OpenedObject>, PortError> {
        if let Some(private) = self.private_for(key)
            && let Some(object) = private.open_boxed(key, range).await?
        {
            return Ok(Some(object));
        }
        self.public.open_boxed(key, range).await
    }

    fn multipart(&self, key: &str) -> Option<&dyn MultipartStore> {
        self.private_for(key)
            .unwrap_or(&*self.public)
            .multipart_dyn(key)
    }

    async fn head(&self, key: &str) -> Result<Option<ObjectInfo>, PortError> {
        if let Some(private) = self.private_for(key)
            && let Some(info) = private.head_boxed(key).await?
        {
            return Ok(Some(info));
        }
        self.public.head_boxed(key).await
    }

    /// From both buckets, so no copy from before the split outlives it.
    async fn delete(&self, key: &str) -> Result<(), PortError> {
        if let Some(private) = self.private_for(key) {
            private.delete_boxed(key).await?;
        }
        self.public.delete_boxed(key).await
    }

    async fn delete_many(&self, keys: &[String]) -> Result<(), PortError> {
        let private: Vec<String> = keys
            .iter()
            .filter(|key| key_access(key) != KeyAccess::Public)
            .cloned()
            .collect();
        if !private.is_empty() {
            self.private.delete_many_boxed(&private).await?;
        }
        self.public.delete_many_boxed(keys).await
    }

    /// The public bucket's objects, and the private keys of the private one.
    async fn list(&self, prefix: &str) -> Result<Vec<ListedObject>, PortError> {
        let mut listed: BTreeMap<String, ListedObject> = BTreeMap::new();
        let private = self.private.list_boxed(prefix).await?;
        let own = private
            .into_iter()
            .filter(|object| key_access(&object.key) != KeyAccess::Public);
        for object in self.public.list_boxed(prefix).await?.into_iter().chain(own) {
            listed.insert(object.key.clone(), object);
        }
        Ok(listed.into_values().collect())
    }
}

/// Where this server hands out objects: `<origin>/api/storage/public/<key>`
/// and `<origin>/api/storage/private/<key>`.
const FILE_PATHS: [&str; 2] = ["/api/storage/public/", "/api/storage/private/"];

/// A link to a stored file, as [`map_file_links`] finds one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileLink<'a> {
    /// The link without a signature.
    pub url: &'a str,
    /// The object's key, decoded.
    pub key: String,
}

/// Whether a link ends before `c`, in HTML, JSON or plain text.
fn ends_link(c: char) -> bool {
    c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>' | '(' | ')' | '\\' | '`')
}

/// `decodeURIComponent`; `None` for a bad escape.
fn decode(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// How long a signature (`?exp=…&sig=…`, `&` escaped or not) at the start of
/// `text` is; 0 without one.
fn signature_length(text: &str) -> usize {
    let run =
        |text: &str, keep: fn(char) -> bool| text.find(|c: char| !keep(c)).unwrap_or(text.len());
    let Some(exp) = text.strip_prefix("?exp=") else {
        return 0;
    };
    let after = &exp[run(exp, |c| c.is_ascii_digit())..];
    let Some(sig) = after
        .strip_prefix("&amp;sig=")
        .or_else(|| after.strip_prefix("&sig="))
    else {
        return 0;
    };
    let end = run(sig, |c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'));
    text.len() - sig.len() + end
}

/// `text` with the links to stored files `replace` answers for replaced (a
/// signature on them included); `None` when none was. A link is one to the
/// file routes above, on any host, or to `public_url`, the public bucket's
/// own address. The text may be HTML or JSON as it stands.
pub fn map_file_links(
    text: &str,
    public_url: Option<&str>,
    mut replace: impl FnMut(&FileLink<'_>) -> Option<String>,
) -> Option<String> {
    let base = public_url
        .map(|url| url.trim_end_matches('/'))
        .filter(|url| !url.is_empty())
        .map(|url| format!("{url}/"));
    let mut out = String::new();
    // Up to where `text` is copied, and from where it is searched.
    let (mut copied, mut from) = (0, 0);
    loop {
        let rest = &text[from..];
        let route = FILE_PATHS
            .iter()
            .filter_map(|path| rest.find(path).map(|at| (at, path.len(), true)))
            .min();
        let own = base
            .as_deref()
            .and_then(|base| rest.find(base).map(|at| (at, base.len(), false)));
        let Some((at, length, on_route)) = [route, own].into_iter().flatten().min() else {
            break;
        };
        let key_start = from + at + length;
        let start = if on_route {
            text[copied..from + at]
                .char_indices()
                .rev()
                .find(|(_, c)| ends_link(*c))
                .map_or(copied, |(i, c)| copied + i + c.len_utf8())
        } else {
            from + at
        };
        let key_end = text[key_start..]
            .find(|c: char| ends_link(c) || matches!(c, '?' | '#' | '&'))
            .map_or(text.len(), |i| key_start + i);
        from = key_end;
        let Some(key) = decode(&text[key_start..key_end]).filter(|key| is_safe_key(key)) else {
            continue;
        };
        let link = FileLink {
            url: &text[start..key_end],
            key,
        };
        if let Some(replacement) = replace(&link) {
            out.push_str(&text[copied..start]);
            out.push_str(&replacement);
            from = key_end + signature_length(&text[key_end..]);
            copied = from;
        }
    }
    if copied == 0 {
        return None;
    }
    out.push_str(&text[copied..]);
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::MemoryFileStore;

    #[test]
    fn keys_say_who_may_read_them() {
        for key in [
            "workspaces/ws_1/mail/attachments/msg_1/1_a.pdf",
            "workspaces/ws_1/chat/ch_1/files/x/photo.png",
            "workspaces/ws_1/photos/x/beach.jpg",
            "workspaces/ws_1/accounting/inbox/em_1/invoice.pdf",
            "workspaces/ws_1/documents/root/1_Plan.docx",
        ] {
            assert_eq!(key_access(key), KeyAccess::Members, "{key}");
        }
        for key in [
            "workspaces/ws_1/hr/payslips/2026/slip.pdf",
            "workspaces/ws_1/mail/uploads/mupl_1/a.pdf",
            "workspaces/ws_1/connectors/moneybird/1/bill/2/invoice.pdf",
            "workspaces/ws_1/meeting-recordings/msn_1/rec_1.mp4",
            "reach/org_1/m.eml",
            "imports/tasks/org_1/p/j.json",
            "port-orders/org_1/o/loa.pdf",
        ] {
            assert_eq!(key_access(key), KeyAccess::Server, "{key}");
        }
        for key in [
            "workspaces/ws_1/avatars/contacts/p_1/logo.png",
            "workspaces/ws_1/documents/content/general/1_a/i.png",
            "workspaces/ws_1/mail/signatures/general/1_a/logo.png",
            "workspaces/ws_1/chat",
            "desk/ws_1/inbound/em_1/1_a.pdf",
            "widgets/w/a.png",
        ] {
            assert_eq!(key_access(key), KeyAccess::Public, "{key}");
        }
    }

    #[tokio::test]
    async fn private_keys_go_to_the_private_bucket_and_old_ones_stay_readable() {
        let (private, public) = (
            Arc::new(MemoryFileStore::default()),
            Arc::new(MemoryFileStore::default()),
        );
        let store = SplitStore::new(private.clone(), public.clone());
        let chat = "workspaces/ws_1/chat/ch_1/files/x/new.png";
        let old = "workspaces/ws_1/chat/ch_1/files/x/old.png";
        let avatar = "workspaces/ws_1/avatars/a.png";
        let options = PutOptions::default();
        public
            .put(old, b"old".to_vec(), &options)
            .await
            .expect("store");
        store
            .put(chat, b"new".to_vec(), &options)
            .await
            .expect("store");
        store
            .put(avatar, b"a".to_vec(), &options)
            .await
            .expect("store");
        assert_eq!(private.keys(), vec![chat.to_owned()]);
        assert_eq!(public.keys(), vec![avatar.to_owned(), old.to_owned()]);
        assert_eq!(
            store
                .get(old)
                .await
                .expect("read")
                .expect("an object")
                .bytes,
            b"old"
        );
        assert_eq!(
            store
                .get(chat)
                .await
                .expect("read")
                .expect("an object")
                .bytes,
            b"new"
        );
        assert!(store.head(chat).await.expect("store").is_some());
        let listed = store.list("workspaces/ws_1/chat/").await.expect("store");
        let keys: Vec<&str> = listed.iter().map(|o| o.key.as_str()).collect();
        assert_eq!(keys, [chat, old]);
        // A private-bucket object of another kind is not this store's.
        private
            .put("workspaces/ws_1/drive/x", vec![], &options)
            .await
            .expect("store");
        assert_eq!(
            store.get("workspaces/ws_1/drive/x").await.expect("store"),
            None
        );
        assert_eq!(
            store.list("workspaces/ws_1/drive/").await.expect("store"),
            []
        );
        store.delete(chat).await.expect("store");
        store.delete_many(&[old.to_owned()]).await.expect("store");
        assert_eq!(private.keys(), vec!["workspaces/ws_1/drive/x".to_owned()]);
        assert_eq!(public.keys(), vec![avatar.to_owned()]);
    }

    #[test]
    fn links_are_found_in_html_json_and_text() {
        const PUBLIC: &str = "https://files.example";
        let mark = |link: &FileLink<'_>| Some(format!("[{}|{}]", link.url, link.key));
        let map = |text: &str| map_file_links(text, Some(PUBLIC), mark);
        assert_eq!(
            map(r#"<img src="https://app.example/api/storage/public/a/b%20c.png"> x"#)
                .expect("store"),
            r#"<img src="[https://app.example/api/storage/public/a/b%20c.png|a/b c.png]"> x"#
        );
        // JSON as it stands, two links, one of them signed.
        assert_eq!(
            map(r#"{"h":"<img src=\"https://files.example/a/1.png\">","u":"https://x/api/storage/private/a/2?exp=12&sig=a-_9"}"#)
                .expect("store"),
            r#"{"h":"<img src=\"[https://files.example/a/1.png|a/1.png]\">","u":"[https://x/api/storage/private/a/2|a/2]"}"#
        );
        // The bucket's address may itself be the public route.
        assert_eq!(
            map_file_links(
                "https://x/api/storage/public/a/1?exp=1&amp;sig=z, b",
                Some("https://x/api/storage/public"),
                mark
            )
            .expect("store"),
            "[https://x/api/storage/public/a/1|a/1], b"
        );
        // Another query stays, as does everything without a safe key.
        assert_eq!(
            map("https://files.example/a/1?w=2").expect("store"),
            "[https://files.example/a/1|a/1]?w=2"
        );
        assert_eq!(map("https://files.example/a/../1 é"), None);
        assert_eq!(map("https://files.example/a/%zz"), None);
        assert_eq!(map("no links"), None);
        assert_eq!(map_file_links("https://files.example/a", None, mark), None);
        assert_eq!(
            map_file_links("https://files.example/a", Some(PUBLIC), |_| None),
            None
        );
    }
}
