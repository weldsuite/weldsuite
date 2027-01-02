//! The pages that are about something: by the words in them and, when the
//! install's AI has an embedding model, by meaning. One search for everything
//! that uses WeldKnow (its own answers, the search box, agents, mail drafts
//! and the phone); the caller says in which teamspaces.
//!
//! Meaning comes from `search_index`, which the search indexer fills for open
//! teamspaces only (ADR KNOW-004); pages elsewhere are found by their words.
//! The two lists are merged by rank (reciprocal rank fusion), since their
//! scores can't be compared.

use std::collections::HashMap;

use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde_json::Value;
use weldsuite_ai::{Ai, AiCall, Feature, Task, Tier};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::knowledge_pages as pages;

use crate::KnowError;
use crate::content::reading_lines;

/// The most words of a question that are looked up.
const MAX_WORDS: usize = 16;
/// How many of each list are merged.
const CANDIDATES: i64 = 24;
/// Reciprocal rank fusion's constant.
const RANK_OFFSET: f64 = 60.0;
/// Cosine distance above which two texts are not about the same thing.
const FAR: f64 = 0.42;

/// Words that say nothing about the subject, in the languages of the app.
const STOP_WORDS: &[&str] = &[
    "the", "and", "for", "are", "was", "what", "when", "where", "which", "who", "how", "does",
    "did", "can", "our", "you", "your", "with", "from", "this", "that", "have", "has", "not",
    "about", "much", "many", "will", "should", "een", "het", "van", "voor", "met", "wat", "wie",
    "waar", "wanneer", "hoe", "welke", "zijn", "wij", "ons", "onze", "die", "dat", "dit", "niet",
    "kan", "moet", "veel", "over", "wordt", "les", "des", "une", "pour", "que", "qui", "quel",
    "quelle", "est", "sont", "avec", "dans", "nous", "vous", "notre", "sur", "pas", "comment",
    "quand", "los", "las", "del", "una", "para", "por", "con", "qué", "quién", "cómo", "cuándo",
    "cuál", "son", "nuestro", "nuestra", "como", "cuanto",
];

/// A question as a vector, with the model that made it: only vectors of the
/// same model can be compared.
#[derive(Debug, Clone)]
pub struct Meaning {
    pub vector: Vec<f32>,
    pub model: String,
}

/// The vector of `question`, or `None` when the AI has no embedding model or
/// can't be reached: words alone still find most pages. `call` is the
/// caller's own (feature `search-index`, task `embed`), so the use is charged
/// where it belongs.
pub async fn meaning(ai: &Ai, call: &AiCall, question: &str) -> Option<Meaning> {
    if !ai.enabled() || question.trim().is_empty() {
        return None;
    }
    match ai.embed(call, &[question.to_owned()]).await {
        Ok(mut answer) => answer.vectors.pop().map(|vector| Meaning {
            vector,
            model: answer.served.model,
        }),
        Err(error) => {
            tracing::warn!(%error, "[know] no vector for a question, searching by words");
            None
        }
    }
}

/// The pages customers may hear that are about `question`: what a mail draft
/// and the phone agent answer from. Reads nothing more, and asks no model,
/// when no teamspace is switched on for customers.
///
/// # Errors
/// A failed statement.
pub async fn for_customers(
    db: &PgPool,
    ai: Option<&Ai>,
    workspace_id: &str,
    master: Option<PgPool>,
    question: &str,
    limit: usize,
) -> Result<Vec<Found>, KnowError> {
    let spaces = crate::space_use::for_customers(db).await?;
    if spaces.is_empty() {
        return Ok(Vec::new());
    }
    let meaning = match ai {
        Some(ai) => meaning(ai, &search_call(db, workspace_id, master), question).await,
        None => None,
    };
    find(db, &spaces, question, meaning.as_ref(), limit).await
}

/// The call a question's vector is charged to when no member asked it.
#[must_use]
pub fn search_call(db: &PgPool, workspace_id: &str, master: Option<PgPool>) -> AiCall {
    AiCall::new(workspace_id, Feature::SearchIndex, Task::Embed, Tier::Free)
        .tenant(db.clone())
        .master(master)
        .op("know_search")
}

/// A page that is about the question.
#[derive(Debug, Clone)]
pub struct Found {
    pub page: pages::Model,
    pub score: f64,
}

impl Found {
    /// The lines of the page that share the most words with the question, in
    /// reading order: what a result shows.
    #[must_use]
    pub fn passage(&self, question: &str) -> Option<String> {
        best_line(&self.page, question)
    }
}

fn best_line(page: &pages::Model, question: &str) -> Option<String> {
    let words = search_words(question);
    let all = reading_lines(page.content_json.as_ref().unwrap_or(&Value::Null));
    let score = |line: &str| {
        let line = line.to_lowercase();
        words.iter().filter(|word| line.contains(*word)).count()
    };
    let best = all.iter().map(|line| score(line)).max().unwrap_or(0);
    // The longest of the best: a heading says less than the sentence under it.
    all.iter()
        .filter(|line| score(line) == best)
        .max_by_key(|line| line.chars().count().min(220))
        .map(|line| cut(line, 220))
}

fn cut(text: &str, length: usize) -> String {
    if text.chars().count() <= length {
        return text.to_owned();
    }
    let short: String = text.chars().take(length).collect();
    let end = short.rfind(' ').unwrap_or(short.len());
    format!("{}…", &short[..end])
}

/// The words worth looking up, each cut to its stem: `warranties` is found by
/// `warranty`, in any language.
#[must_use]
pub fn search_words(question: &str) -> Vec<String> {
    let mut words: Vec<String> = Vec::new();
    for word in question
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| {
            let length = word.chars().count();
            (length > 2 || word.chars().any(|c| c.is_ascii_digit())) && !STOP_WORDS.contains(word)
        })
    {
        let length = word.chars().count();
        let keep = if length > 6 { length - 2 } else { length };
        let stem: String = word.chars().take(keep).collect();
        if !words.contains(&stem) {
            words.push(stem);
        }
    }
    words.truncate(MAX_WORDS);
    words
}

/// The live pages of `spaces` that are about `question`, the best first.
///
/// # Errors
/// A failed statement.
pub async fn find(
    db: &PgPool,
    spaces: &[String],
    question: &str,
    meaning: Option<&Meaning>,
    limit: usize,
) -> Result<Vec<Found>, KnowError> {
    if spaces.is_empty() {
        return Ok(Vec::new());
    }
    let words = search_words(question);
    let mut scores: HashMap<String, f64> = HashMap::new();
    let by_words = if words.is_empty() {
        Vec::new()
    } else {
        by_words(db, spaces, &words).await?
    };
    let by_meaning = match meaning {
        Some(meaning) => by_meaning(db, spaces, meaning).await?,
        None => Vec::new(),
    };
    for list in [by_words, by_meaning] {
        let mut rank = RANK_OFFSET;
        for id in list {
            rank += 1.0;
            *scores.entry(id).or_default() += 1.0 / rank;
        }
    }
    let mut ranked: Vec<(String, f64)> = scores.into_iter().collect();
    ranked.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    ranked.truncate(limit);
    let mut models: HashMap<String, pages::Model> = pages::Entity::find()
        .filter(pages::Column::Id.is_in(ranked.iter().map(|(id, _)| id.clone())))
        .filter(pages::Column::DeletedAt.is_null())
        .all(&orm(db))
        .await?
        .into_iter()
        .map(|page| (page.id.clone(), page))
        .collect();
    Ok(ranked
        .into_iter()
        .filter_map(|(id, score)| models.remove(&id).map(|page| Found { page, score }))
        .collect())
}

#[allow(
    clippy::disallowed_methods,
    reason = "Postgres full-text search: tsvector and ts_rank have no entity form"
)]
async fn by_words(
    db: &PgPool,
    spaces: &[String],
    words: &[String],
) -> Result<Vec<String>, sea_orm::DbErr> {
    // The words hold letters and digits only (`search_words`).
    let query = words
        .iter()
        .map(|word| format!("{word}:*"))
        .collect::<Vec<_>>()
        .join(" | ");
    sqlx::query_scalar(
        "select id from (
           select p.id, p.updated_at,
                  setweight(to_tsvector('simple', coalesce(p.title, '')), 'A') ||
                  setweight(to_tsvector('simple', left(coalesce(p.content_text, ''), 200000)), 'B') as words
           from knowledge_pages p
           where p.space_id = any($1) and p.deleted_at is null
         ) page, to_tsquery('simple', $2) wanted
         where words @@ wanted
         order by ts_rank(words, wanted, 1) desc, updated_at desc, id
         limit $3",
    )
    .bind(spaces)
    .bind(query)
    .bind(CANDIDATES)
    .fetch_all(db)
    .await
    .map_err(weldsuite_db::orm_error)
}

/// `[0.1,0.2]`, as pgvector reads it.
fn vector_text(vector: &[f32]) -> String {
    let parts: Vec<String> = vector.iter().map(f32::to_string).collect();
    format!("[{}]", parts.join(","))
}

#[allow(
    clippy::disallowed_methods,
    reason = "pgvector's distance operator has no entity form"
)]
async fn by_meaning(
    db: &PgPool,
    spaces: &[String],
    meaning: &Meaning,
) -> Result<Vec<String>, sea_orm::DbErr> {
    sqlx::query_scalar(
        "select entity_id from (
           select s.entity_id, min(s.embedding <=> $1::vector)::float8 as distance
           from search_index s
           join knowledge_pages p on p.id = s.entity_id and p.deleted_at is null
           where s.entity_type = 'knowledge_page' and s.embed_model = $2 and p.space_id = any($3)
           group by s.entity_id
         ) near
         where distance < $4
         order by distance, entity_id
         limit $5",
    )
    .bind(vector_text(&meaning.vector))
    .bind(&meaning.model)
    .bind(spaces)
    .bind(FAR)
    .bind(CANDIDATES)
    .fetch_all(db)
    .await
    .map_err(weldsuite_db::orm_error)
}

/// What a model reads of the pages: `[1] Title` and the text under it, cut so
/// the whole stays within `budget` characters.
#[must_use]
pub fn as_sources(found: &[Found], budget: usize) -> String {
    let each = budget / found.len().max(1);
    found
        .iter()
        .enumerate()
        .map(|(index, found)| {
            let text: String =
                reading_lines(found.page.content_json.as_ref().unwrap_or(&Value::Null))
                    .join("\n")
                    .chars()
                    .take(each)
                    .collect();
            format!("[{}] {}\n{text}", index + 1, found.page.title)
        })
        .collect::<Vec<_>>()
        .join("\n\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_question_is_looked_up_by_the_words_that_matter() {
        assert_eq!(
            search_words("How long is the warranty on oak tops?"),
            ["long", "warran", "oak", "tops"]
        );
        assert_eq!(
            search_words("Hoeveel kost een bezoek? 50 km"),
            ["hoeve", "kost", "bezoek", "50"]
        );
        assert_eq!(search_words("a:* | b' the"), Vec::<String>::new());
    }

    #[test]
    fn a_long_line_is_cut_at_a_word() {
        assert_eq!(cut("one two three", 9), "one two…");
        assert_eq!(cut("one", 9), "one");
    }
}
