//! One reader per mailbox at a time: two at once would both store, and tell
//! about, the same new message. Kept in the cache and not in the database, as
//! a workspace's pool may be a single connection, which the reader needs.
//!
//! Nobody waits: the mail of every workspace comes in through the same few
//! workers. Who finds the mailbox taken leaves a note, and the reader that has
//! it asks for another read when it is done.

use std::time::Duration;

use weldsuite_ports::{DynCache, PortError};

/// Longer than one read takes; a reader that died leaves the mailbox taken
/// this long.
const TURN: Duration = Duration::from_secs(300);
/// How long a note is kept.
const NOTE: Duration = Duration::from_secs(3600);

fn turn_key(account_id: &str) -> String {
    format!("outlook_mail_read:{account_id}")
}

fn note_key(account_id: &str) -> String {
    format!("outlook_mail_again:{account_id}")
}

async fn try_take(cache: &dyn DynCache, account_id: &str) -> Result<bool, PortError> {
    let key = turn_key(account_id);
    // Read first: counting a mailbox that is taken would extend the turn.
    Ok(cache.get_boxed(&key).await?.is_none()
        && cache.increment_boxed(&key, 1, Some(TURN)).await? == 1)
}

/// Whether the mailbox may be read now. Otherwise its reader has a note.
pub(crate) async fn take(cache: &dyn DynCache, account_id: &str) -> Result<bool, PortError> {
    if try_take(cache, account_id).await? {
        return Ok(true);
    }
    cache
        .put_boxed(&note_key(account_id), "1", Some(NOTE))
        .await?;
    // The reader may have looked for a note just before this one was there.
    try_take(cache, account_id).await
}

/// Ends a turn; whether somebody left a note meanwhile.
pub(crate) async fn end(cache: &dyn DynCache, account_id: &str) -> Result<bool, PortError> {
    cache.delete_boxed(&turn_key(account_id)).await?;
    let note = note_key(account_id);
    let noted = cache.get_boxed(&note).await?.is_some();
    if noted {
        cache.delete_boxed(&note).await?;
    }
    Ok(noted)
}

#[cfg(test)]
mod tests {
    use weldsuite_ports::MemoryCache;

    use super::*;

    #[tokio::test]
    async fn a_second_reader_leaves_a_note_instead_of_waiting() {
        let cache = MemoryCache::default();
        assert!(take(&cache, "a").await.expect("cache"));
        assert!(!take(&cache, "a").await.expect("cache"));
        assert!(take(&cache, "b").await.expect("cache"), "another mailbox");
        assert!(end(&cache, "a").await.expect("cache"), "read once more");
        assert!(take(&cache, "a").await.expect("cache"));
        assert!(
            !end(&cache, "a").await.expect("cache"),
            "one note, one read"
        );
    }
}
