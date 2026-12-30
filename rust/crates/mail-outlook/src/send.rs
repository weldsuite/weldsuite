//! Sending from a connected mailbox: the message becomes a draft at
//! Microsoft and the draft is sent, so Outlook has it in Sent Items and the
//! answer names the Message-ID recipients get.

use std::sync::Arc;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64;
use serde_json::{Value, json};
use weldsuite_db::PgPool;
use weldsuite_mail_domain::outbound::mime::{MailAddress, MimeMessage, build_rfc5322};
use weldsuite_mail_domain::outbound::transmit::parse_from;
use weldsuite_mail_domain::outbound::{
    ConnectedMailboxes, ConnectedSend, ConnectedSendError, MimeAttachment, SendEmailParams,
};
use weldsuite_msgraph as msgraph;
use weldsuite_ports::{BoxFuture, HttpRequest};

use crate::graph::{GraphError, Outlook, failed};

/// A header on what goes out from here: its copy in Sent Items is in the
/// mailbox already.
pub(crate) const SENT_HERE_HEADER: &str = "X-WeldSuite-Mailbox";

/// Attachments up to this in all go with the message itself: Graph takes
/// requests of 4 MB, and base64 is applied twice.
const INLINE_BYTES: usize = 1024 * 1024;
/// From here on a file needs an upload session.
const SESSION_BYTES: usize = 3 * 1024 * 1024;
/// One piece of an upload.
const CHUNK_BYTES: usize = 3 * 1024 * 1024;

/// [`ConnectedMailboxes`] over Graph.
pub struct OutlookSender(pub Arc<Outlook>);

impl ConnectedMailboxes for OutlookSender {
    fn send<'a>(
        &'a self,
        db: &'a PgPool,
        account_id: &'a str,
        params: &'a SendEmailParams,
    ) -> BoxFuture<'a, Result<ConnectedSend, ConnectedSendError>> {
        Box::pin(async move {
            if !weldsuite_outside_eu::allowed(
                db,
                weldsuite_outside_eu::ServiceId::Microsoft,
                &format!("mail outlook send {account_id}"),
            )
            .await
            {
                return Err(ConnectedSendError::SwitchedOff);
            }
            send(&self.0, db, account_id, params)
                .await
                .map_err(|error| match error {
                    GraphError::SignedOut => ConnectedSendError::SignedOut,
                    GraphError::Throttled(_) => ConnectedSendError::RateLimited,
                    error => ConnectedSendError::Failed(error.to_string()),
                })
        })
    }
}

/// The attachments that go with the message, and those uploaded after it.
fn split(attachments: &[MimeAttachment]) -> (Vec<MimeAttachment>, Vec<&MimeAttachment>) {
    let mut left = INLINE_BYTES;
    let (mut inline, mut uploads) = (Vec::new(), Vec::new());
    for attachment in attachments {
        if attachment.content.len() <= left {
            left -= attachment.content.len();
            inline.push(attachment.clone());
        } else {
            uploads.push(attachment);
        }
    }
    (inline, uploads)
}

async fn send(
    outlook: &Outlook,
    db: &PgPool,
    account_id: &str,
    params: &SendEmailParams,
) -> Result<ConnectedSend, GraphError> {
    let (inline, uploads) = split(&params.attachments);
    let mut headers = params.headers.clone();
    headers.push((SENT_HERE_HEADER.to_owned(), account_id.to_owned()));
    let built = build_rfc5322(&MimeMessage {
        from: Some(parse_from(&params.from)),
        to: params.to.iter().map(MailAddress::new).collect(),
        cc: params.cc.iter().map(MailAddress::new).collect(),
        reply_to: params.reply_to.as_ref().map(MailAddress::new),
        subject: params.subject.clone(),
        text: params.text.clone(),
        html: params.html.clone(),
        message_id: None,
        headers,
        attachments: inline,
    })
    .map_err(failed)?;
    let mut create = HttpRequest::empty("POST", format!("{}/me/messages", msgraph::API_BASE))
        .header("Content-Type", "text/plain");
    create.body = Some(BASE64.encode(&built.raw).into_bytes());
    let draft = outlook.call(db, account_id, create).await?.json();
    let id = draft["id"]
        .as_str()
        .filter(|id| !id.is_empty())
        .ok_or_else(|| GraphError::Failed("Microsoft Graph made a draft without an id".into()))?;
    let url = format!(
        "{}/me/messages/{}",
        msgraph::API_BASE,
        msgraph::path_segment(id)
    );
    if let Err(error) = complete(outlook, db, account_id, &url, params, &uploads).await {
        // Not sent, so nothing of it stays in the person's Drafts.
        if let Err(error) = outlook
            .call(db, account_id, HttpRequest::empty("DELETE", url))
            .await
        {
            tracing::warn!(%error, account_id, "[Outlook] a draft that was not sent stays behind");
        }
        return Err(error);
    }
    // After this the draft may have gone out, also when the answer got lost.
    outlook
        .call(
            db,
            account_id,
            HttpRequest::empty("POST", format!("{url}/send")).header("Content-Length", "0"),
        )
        .await?;
    Ok(ConnectedSend {
        message_id: draft["internetMessageId"]
            .as_str()
            .filter(|id| !id.is_empty())
            .map_or(built.message_id, str::to_owned),
        provider_message_id: id.to_owned(),
    })
}

/// What the message itself doesn't carry: the blind recipients (they are
/// never in its headers) and the larger files.
async fn complete(
    outlook: &Outlook,
    db: &PgPool,
    account_id: &str,
    url: &str,
    params: &SendEmailParams,
    uploads: &[&MimeAttachment],
) -> Result<(), GraphError> {
    if !params.bcc.is_empty() {
        let bcc: Vec<Value> = params
            .bcc
            .iter()
            .map(|address| json!({ "emailAddress": { "address": address } }))
            .collect();
        let request = HttpRequest::json("PATCH", url, &json!({ "bccRecipients": bcc }));
        outlook.call(db, account_id, request).await?;
    }
    for attachment in uploads {
        if attachment.content.len() < SESSION_BYTES {
            let mut file = described(attachment);
            file["@odata.type"] = json!("#microsoft.graph.fileAttachment");
            file["contentBytes"] = json!(BASE64.encode(&attachment.content));
            let request = HttpRequest::json("POST", format!("{url}/attachments"), &file);
            outlook.call(db, account_id, request).await?;
        } else {
            upload(outlook, db, account_id, url, attachment).await?;
        }
    }
    Ok(())
}

fn described(attachment: &MimeAttachment) -> Value {
    let mut out = json!({
        "name": attachment.filename,
        "contentType": attachment
            .content_type
            .as_deref()
            .filter(|t| !t.is_empty())
            .unwrap_or("application/octet-stream"),
        "isInline": attachment.cid.is_some(),
    });
    if let Some(cid) = &attachment.cid {
        out["contentId"] = json!(cid);
    }
    out
}

/// A file in pieces, through an upload session.
async fn upload(
    outlook: &Outlook,
    db: &PgPool,
    account_id: &str,
    url: &str,
    attachment: &MimeAttachment,
) -> Result<(), GraphError> {
    let size = attachment.content.len();
    let mut item = described(attachment);
    item["attachmentType"] = json!("file");
    item["size"] = json!(size);
    let request = HttpRequest::json(
        "POST",
        format!("{url}/attachments/createUploadSession"),
        &json!({ "AttachmentItem": item }),
    );
    let session = outlook.call(db, account_id, request).await?.json();
    let target = session["uploadUrl"]
        .as_str()
        .filter(|url| url.starts_with("https://"))
        .ok_or_else(|| GraphError::Failed("Microsoft Graph opened no upload".into()))?;
    let mut start = 0;
    for chunk in attachment.content.chunks(CHUNK_BYTES) {
        let end = start + chunk.len();
        // The address carries its own authorization: no token of ours.
        let mut request = HttpRequest::empty("PUT", target)
            .header("Content-Type", "application/octet-stream")
            .header("Content-Range", format!("bytes {start}-{}/{size}", end - 1));
        request.body = Some(chunk.to_vec());
        let response = outlook.http.send(request).await.map_err(failed)?;
        crate::graph::answer(response)?;
        start = end;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(name: &str, size: usize) -> MimeAttachment {
        MimeAttachment {
            filename: name.to_owned(),
            content_type: None,
            content: vec![0; size],
            cid: None,
        }
    }

    #[test]
    fn small_files_travel_with_the_message() {
        let files = [
            file("a", 700 * 1024),
            file("b", 700 * 1024),
            file("c", 1024),
        ];
        let (inline, uploads) = split(&files);
        let names = |files: Vec<&MimeAttachment>| -> Vec<String> {
            files.iter().map(|f| f.filename.clone()).collect()
        };
        assert_eq!(names(inline.iter().collect()), ["a", "c"]);
        assert_eq!(names(uploads), ["b"]);
    }
}
