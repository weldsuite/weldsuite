//! A file someone added: text as it is, a PDF or photo read by OCR (AI).

use base64::Engine;
use serde::Deserialize;
use weldsuite_ai::{Document, Task};

use super::Services;
use crate::wire::invalid;
use crate::{Caller, Refusal};

const MAX_BYTES: usize = 10 * 1024 * 1024;

#[derive(Debug, Deserialize)]
pub(crate) struct File {
    pub(crate) name: String,
    pub(crate) mime: String,
    /// Base64.
    pub(crate) data: String,
}

impl File {
    fn bytes(&self) -> Result<Vec<u8>, Refusal> {
        base64::engine::general_purpose::STANDARD
            .decode(self.data.trim())
            .ok()
            .filter(|bytes| !bytes.is_empty() && bytes.len() <= MAX_BYTES)
            .ok_or_else(|| invalid("file", "The file cannot be read, or is larger than 10 MB"))
    }

    /// Whether this is a plain text file (CSV).
    pub(crate) fn is_text(&self) -> bool {
        let mime = self.mime.to_ascii_lowercase();
        let name = self.name.to_ascii_lowercase();
        mime.starts_with("text/")
            || [".csv", ".tsv", ".txt"]
                .iter()
                .any(|end| name.ends_with(end))
    }

    /// The text in the file.
    pub(crate) async fn read(
        &self,
        services: &Services,
        caller: &Caller,
        op: &str,
    ) -> Result<String, Refusal> {
        let data = self.bytes()?;
        if self.is_text() {
            // Spreadsheets often save Latin-1; its bytes are its code points.
            return Ok(match String::from_utf8(data) {
                Ok(text) => text.trim_start_matches('\u{feff}').to_owned(),
                Err(error) => error.into_bytes().into_iter().map(char::from).collect(),
            });
        }
        let mime = self.mime.to_ascii_lowercase();
        if !(mime == "application/pdf" || mime.starts_with("image/")) {
            return Err(invalid("file", "Add a PDF, a photo or a CSV file"));
        }
        let (ai, call) = services
            .call(
                &caller.workspace_id,
                Some(&caller.user_id),
                &caller.db,
                Task::Ocr,
                op,
            )
            .await?;
        let read = ai
            .ocr(
                &call,
                Document {
                    mime,
                    name: Some(self.name.clone()),
                    data,
                    extract: None,
                    prompt: None,
                },
            )
            .await
            .map_err(|error| Refusal::from(error.into_api_error()))?;
        Ok(read
            .pages
            .into_iter()
            .map(|page| page.markdown)
            .collect::<Vec<_>>()
            .join("\n\n"))
    }
}
