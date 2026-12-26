//! `POST /weldagent/conversations/:conversationId/messages/:messageId/report`:
//! someone reports an agent's reply as offensive or wrong, from the app. Google
//! Play asks it of every app that shows AI replies ("in-app user reporting or
//! flagging features").
//!
//! The report is an email to WeldSuite's support with the reply, what the
//! person wrote about it and the ids to find it by. The rest of the chat isn't
//! sent: it is the workspace's, and the person only chose to share this reply.

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use http::HeaderMap;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::json;
use weldsuite_db::orm;
use weldsuite_kit::validation::Presence;
use weldsuite_kit::{ApiError, Data};
use weldsuite_ports::{Mailbox, OutgoingMail};
use weldsuite_schema::tenant::weldagent_conversations::{self as conversations, Column};
use weldsuite_schema::tenant::weldagent_messages::{self, Column as Message};

use crate::run::unavailable;
use crate::{AgentState, Caller, failed, validate};

/// Who reads the reports.
const REPORTS_TO: &str = "support@weldsuite.eu";
/// The system sender; `SYSTEM_EMAIL_FROM` replaces it in the transport.
const FROM: &str = "notifications@mail.weldsuite.eu";
const COMMENT_MAX: usize = 2000;

/// The agent and the reply's text; `None` unless it is an agent's reply in
/// one of the caller's own chats.
async fn reply(
    caller: &Caller,
    conversation_id: &str,
    message_id: &str,
) -> Result<Option<(Option<String>, String)>, DbErr> {
    let db = orm(&caller.db);
    let agent: Option<Option<String>> = conversations::Entity::find()
        .select_only()
        .column(Column::AgentId)
        .filter(Column::Id.eq(conversation_id))
        .filter(Column::UserId.eq(&caller.user_id))
        .filter(Column::DeletedAt.is_null())
        .into_tuple()
        .one(&db)
        .await?;
    let Some(agent) = agent else {
        return Ok(None);
    };
    let content: Option<String> = weldagent_messages::Entity::find()
        .select_only()
        .column(Message::Content)
        .filter(Message::Id.eq(message_id))
        .filter(Message::ConversationId.eq(conversation_id))
        .filter(Message::Role.eq("assistant"))
        .filter(Message::DeletedAt.is_null())
        .into_tuple()
        .one(&db)
        .await?;
    Ok(content.map(|content| (agent, content)))
}

/// `POST …/report` with an optional `comment`.
pub(crate) async fn report(
    State(state): State<AgentState>,
    caller: Caller,
    Path((conversation_id, message_id)): Path<(String, String)>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let comment = match validate(&headers, &body, |issues, fields| {
        issues
            .text(
                fields,
                "comment",
                Presence::Optional,
                None,
                Some(COMMENT_MAX),
            )
            .into_option()
            .unwrap_or_default()
    }) {
        Ok(comment) => comment,
        Err(response) => return response,
    };
    let Some(mail) = state.report_mail.as_deref() else {
        return unavailable();
    };
    let (agent_id, content) = match reply(&caller, &conversation_id, &message_id).await {
        Ok(Some(found)) => found,
        Ok(None) => return ApiError::not_found("Message", Some(&message_id)).into_response(),
        Err(error) => return failed(&error, "weldagent", "Failed to report message"),
    };
    let comment = match comment.trim() {
        "" => "(nothing)",
        text => text,
    };
    let text = format!(
        "Someone reported a WeldAgent reply.\n\n\
         What they wrote:\n{comment}\n\n\
         The reply:\n{content}\n\n\
         Workspace: {}\nPerson: {}\nAgent: {}\nChat: {conversation_id}\nMessage: {message_id}\n",
        caller.workspace_id,
        caller.user_id,
        agent_id.as_deref().unwrap_or("none"),
    );
    let sent = mail
        .send_boxed(OutgoingMail {
            from: Mailbox::new(FROM).named("WeldSuite"),
            to: vec![Mailbox::new(REPORTS_TO)],
            cc: Vec::new(),
            bcc: Vec::new(),
            reply_to: None,
            subject: "A WeldAgent reply was reported".to_owned(),
            html: format!(
                "<pre style=\"font-family:inherit;white-space:pre-wrap\">{}</pre>",
                escape_html(&text)
            ),
            text,
            attachments: Vec::new(),
            headers: vec![("Auto-Submitted".to_owned(), "auto-generated".to_owned())],
        })
        .await;
    match sent {
        Ok(_) => Data(json!({ "reported": true })).into_response(),
        Err(error) => failed(&error, "weldagent", "Failed to report message"),
    }
}

fn escape_html(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}
