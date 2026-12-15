//! The spike's proofs: tables, writing, replace files, upkeep, queries and
//! the compiler's SQL corpus, on Iceberg in a temp dir with the SQL catalog
//! on Postgres (`WELDSUITE_TEST_DATABASE_URL`; skipped without it). The
//! corpus also runs over the fixture in memory, without Postgres.

mod corpus;
mod fixture;
mod lake;
mod memory_corpus;
mod queries;
mod store;
mod upkeep;
