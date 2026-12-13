# @weldsuite/ai

The AI catalog and the rate table, as data. Nothing in this package calls a
model: every AI call runs in the Rust backend, through `rust/crates/ai` (ADR
AI-012). The package is pure TypeScript with no environment, network or
database access.

| File | What it holds |
| --- | --- |
| `src/catalog.ts` | The providers with their region (Mistral, Anthropic, OpenAI, and `compat` for a self-hosted install's own OpenAI-compatible endpoint), the models with their capabilities, each provider's task map, what each task needs, and the features a workspace admin can route |
| `src/billing-rates.ts` | `MODEL_PRICES` (published list prices per million tokens, per OCR page or per audio minute), `PROVIDER_MARKUP`, `CREDITS_PER_USD` and the cost helpers (AI-006) |
| `src/models.ts` | Model id constants that `catalog.ts` builds on; `recommended` names the tasks |

## How the backend gets it

`pnpm rust:catalogs` (`scripts/rust-catalogs.ts`) exports the catalog and the
rate table to `rust/catalogs/ai.json`, which `rust/crates/ai` compiles in
(`catalog.rs`). A Rust test checks that the crate's enums (`ProviderId`,
`Task`, `Feature`, `Capability`) match the JSON both ways, and CI's Lint job
runs `pnpm rust:catalogs --check`, so a change here without the export fails.

The frontends don't import this package. They get the providers, models and
key sources from the backend: `/config.json` (`ai`) and
`GET /api/ai-settings`.

## Changing it

1. Edit `catalog.ts` or `billing-rates.ts`. A new model needs its price in
   `MODEL_PRICES`: an unpriced model is billed at the fallback rate and logged.
2. A new feature or task also needs its variant in the Rust enums in
   `rust/crates/ai/src/catalog.rs`, and a call site that asks for it.
3. Run `pnpm rust:catalogs` and commit `rust/catalogs/ai.json` with the change.
4. Run `pnpm --filter @weldsuite/ai test`, and `cargo test -p weldsuite-ai`
   for the Rust side.

How the backend picks a model, falls back and charges credits is described in
`design/platform/ai-platform.md` in `weldsuite-documentation`.
