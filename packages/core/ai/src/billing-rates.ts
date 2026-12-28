/**
 * AI credit pricing: the shared rate table and pure cost math (ADR AI-006).
 *
 * The one source of truth for what an AI call costs. Nothing in TypeScript
 * charges with it any more: `pnpm rust:catalogs` exports the table to
 * `rust/catalogs/ai.json`, and `rust/crates/ai` (`billing.rs`) charges every
 * call from it. The helpers below mirror that math.
 *
 * Pure: no database, no wallet.
 *
 * MODEL_PRICES holds each model's published API list price in USD per 1M
 * tokens (input / output), per OCR page or per minute of audio. Update a
 * number here when a provider changes its price. Rows for models that no
 * provider in `catalog.ts` serves (Workers AI `@cf/…`, Google, `typesafe/jev`,
 * the bare `claude-…` ids and older Claude and OpenAI models) are left from
 * the deleted Cloudflare gateway and Claude Managed Agents.
 *
 * A call costs rawProviderCostUSD × PROVIDER_MARKUP × CREDITS_PER_USD tokens,
 * charged in thousandths of a token with no minimum (ADR AI-013). The margin
 * over provider cost is PROVIDER_MARKUP; CREDITS_PER_USD turns a dollar of
 * marked-up cost into 100 tokens. A token sells for €0.01 (ADR BILL-016), so
 * a dollar of AI cost is priced as a euro.
 */

export interface ModelPrice {
  /** USD per 1M input tokens. */
  inputPerM: number;
  /** USD per 1M output tokens. */
  outputPerM: number;
  /** USD per page read (OCR models). */
  perPage?: number;
  /** USD per page read with document annotations (structured extraction). */
  perPageAnnotated?: number;
  /** USD per minute of audio (transcription models). */
  perMinute?: number;
}

export interface AiUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  /** Pages an OCR model read (priced with `perPage`). */
  pages?: number;
  /** Of those, the pages read with document annotations (`perPageAnnotated`). */
  annotatedPages?: number;
  /** Seconds of audio transcribed (priced with `perMinute`). */
  audioSeconds?: number;
}

export const MODEL_PRICES: Record<string, ModelPrice> = {
  // Anthropic
  'anthropic/claude-sonnet-4-5': { inputPerM: 3, outputPerM: 15 },
  'anthropic/claude-sonnet-4-6': { inputPerM: 3, outputPerM: 15 },
  'anthropic/claude-haiku-4-5': { inputPerM: 1, outputPerM: 5 },
  'anthropic/claude-opus-4-1': { inputPerM: 15, outputPerM: 75 },
  'anthropic/claude-opus-5-5': { inputPerM: 4, outputPerM: 20 },
  'anthropic/claude-sonnet-5-5': { inputPerM: 2, outputPerM: 10 },
  // Up to 100K-token prompts ($0.50 / $2.50 beyond).
  'anthropic/claude-haiku-5-5': { inputPerM: 0.1, outputPerM: 0.5 },
  // Anthropic, direct (Claude Managed Agents — WeldAgent workspace agents)
  'claude-opus-5-5': { inputPerM: 4, outputPerM: 20 },
  'claude-sonnet-5-5': { inputPerM: 2, outputPerM: 10 },
  // Up to 100K-token prompts ($0.50 / $2.50 beyond).
  'claude-haiku-5-5': { inputPerM: 0.1, outputPerM: 0.5 },
  // OpenAI
  'openai/gpt-5': { inputPerM: 1.25, outputPerM: 10 },
  'openai/gpt-5-mini': { inputPerM: 0.25, outputPerM: 2 },
  'openai/gpt-4o': { inputPerM: 2.5, outputPerM: 10 },
  // Google
  'google-ai-studio/gemini-2.5-flash': { inputPerM: 0.3, outputPerM: 2.5 },
  'google-ai-studio/gemini-2.5-pro': { inputPerM: 1.25, outputPerM: 10 },
  // Embeddings — input-only (no output tokens). Without these they fell through
  // to DEFAULT_PRICE and billed at ~150× the real rate.
  'openai/text-embedding-3-small': { inputPerM: 0.02, outputPerM: 0 },
  'openai/text-embedding-3-large': { inputPerM: 0.13, outputPerM: 0 },
  // Cloudflare Workers AI (@cf/*) — real per-token list price, not "free"
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast': { inputPerM: 0.293, outputPerM: 2.253 },
  '@cf/meta/llama-4-scout-17b-16e-instruct': { inputPerM: 0.27, outputPerM: 0.85 },
  '@cf/qwen/qwen3-30b-a3b-fp8': { inputPerM: 0.051, outputPerM: 0.335 },
  '@cf/meta/llama-3.1-8b-instruct-fast': { inputPerM: 0.045, outputPerM: 0.384 },
  // Mistral, the EU edition's install provider (ADR AI-012, rust/crates/ai).
  // Global never selects these ids. Last verified 2026-11-13 against the model
  // cards on docs.mistral.ai (mistral.ai/pricing lists families, not ids).
  // Medium 3.5 is deprecated (retires 2027-04-30; Large 4 replaces it and
  // costs less); kept so a call that still names it is priced right.
  'mistral/mistral-small-2603': { inputPerM: 0.15, outputPerM: 0.6 },
  'mistral/mistral-medium-3-5': { inputPerM: 1.5, outputPerM: 7.5 },
  'mistral/mistral-large-4-0': { inputPerM: 0.7, outputPerM: 2.1 },
  // Mistral 5 Nano and Flash: public preview, prices as of 2026-12-20
  // (docs.mistral.ai/inference/pricing). Cached input is cheaper at Mistral
  // ($0.0125 and $0.025), but no row here prices cache hits apart.
  'mistral/mistral-5-0-nano': { inputPerM: 0.105, outputPerM: 0.3 },
  'mistral/mistral-5-0-flash': { inputPerM: 0.21, outputPerM: 0.6 },
  // OCR: $4 per 1,000 pages, $5 with document annotations.
  'mistral/mistral-ocr-4-1': { inputPerM: 0, outputPerM: 0, perPage: 0.004, perPageAnnotated: 0.005 },
  'mistral/mistral-embed-2312': { inputPerM: 0.1, outputPerM: 0 },
  // Voxtral Mini Transcribe 3 (public preview): $0.0035 per minute of audio.
  'mistral/voxtral-mini-transcribe-3-0': { inputPerM: 0, outputPerM: 0, perMinute: 0.0035 },
  // Voxtral Mini TTS 3: $13 per million characters of text. A character is
  // counted as an input token, so the price is `inputPerM` (2026-12-28,
  // docs.mistral.ai/inference/pricing).
  'mistral/voxtral-mini-tts-3-0': { inputPerM: 13, outputPerM: 0 },
  // TypeSafe Jev (Workers AI third-party). Rate is approximate — reconcile
  // against the Cloudflare dashboard pricing page; ops ledger is the source
  // of truth for infra spend, not customer billing.
  'typesafe/jev': { inputPerM: 0.15, outputPerM: 0.6 },
};

/** Fallback for other Workers AI models (typical small @cf model). */
export const WORKERS_AI_FALLBACK_PRICE: ModelPrice = { inputPerM: 0.1, outputPerM: 0.4 };
/** Fallback for unknown third-party models — assume Sonnet-class (safe/high). */
export const DEFAULT_PRICE: ModelPrice = { inputPerM: 3, outputPerM: 15 };

/** Margin charged over the raw provider cost. */
export const PROVIDER_MARKUP = 2.5;
/** Credits per USD — MUST match your top-up package (see header). 1 credit = $0.01. */
export const CREDITS_PER_USD = 100;

/** Ids already warned about — keeps a hot loop from spamming the log. */
const warnedUnknownModels = new Set<string>();

/**
 * Price a model by its **canonical** id (`provider/model`), as `price` in
 * `rust/crates/ai/src/catalog.rs` does.
 *
 * Unknown ids still fall back (fail-open — never block a call over pricing) but
 * now warn once: a silent fallback bills an unknown model at Sonnet-class
 * $3/$15, which is exactly how `anthropic/claude-sonnet-4-6` went mispriced
 * until it was added above. If you see this warning, add the real rate.
 */
export function priceForModel(modelId: string): ModelPrice {
  const known = MODEL_PRICES[modelId];
  if (known) return known;

  if (!warnedUnknownModels.has(modelId)) {
    warnedUnknownModels.add(modelId);
    console.warn(
      `[@weldsuite/ai] No published price for model "${modelId}" — billing at the ` +
        `${modelId.startsWith('@cf/') ? 'Workers AI' : 'Sonnet-class'} fallback rate. ` +
        `Add it to MODEL_PRICES in packages/ai/src/billing-rates.ts.`,
    );
  }

  return modelId.startsWith('@cf/') ? WORKERS_AI_FALLBACK_PRICE : DEFAULT_PRICE;
}

/**
 * Raw provider cost of a call, in USD: its tokens, plus its pages and minutes
 * of audio for the models priced by them (Mistral OCR, Voxtral). A call
 * without pages or audio costs exactly what its tokens cost.
 */
export function providerCostUsd(modelId: string, usage: AiUsage): number {
  const price = priceForModel(modelId);
  let cost =
    ((usage.inputTokens ?? 0) / 1_000_000) * price.inputPerM +
    ((usage.outputTokens ?? 0) / 1_000_000) * price.outputPerM;
  if (usage.pages && price.perPage !== undefined) {
    const annotated = Math.min(usage.annotatedPages ?? 0, usage.pages);
    cost += (usage.pages - annotated) * price.perPage + annotated * (price.perPageAnnotated ?? price.perPage);
  }
  if (usage.audioSeconds && price.perMinute !== undefined) {
    cost += (usage.audioSeconds / 60) * price.perMinute;
  }
  return cost;
}

/** Thousandths of a token in a token: AI is charged in these (ADR AI-013). */
export const MILLITOKENS_PER_TOKEN = 1000;

/**
 * Millitokens for one call: markedUpCostUSD × CREDITS_PER_USD × 1000,
 * rounded up, with no minimum. A hair comes off before rounding up, so float
 * error in an exact price doesn't add a millitoken (as `weldsuite-ai` does).
 */
export function millitokensForUsage(modelId: string, usage: AiUsage): number {
  const cost = providerCostUsd(modelId, usage);
  if (!Number.isFinite(cost) || cost <= 0) return 0;
  const millitokens = cost * PROVIDER_MARKUP * CREDITS_PER_USD * MILLITOKENS_PER_TOKEN;
  return Math.max(0, Math.ceil(millitokens - 1e-6));
}

/** Tokens for one call, to the thousandth: {@link millitokensForUsage} / 1000. */
export function creditsForUsage(modelId: string, usage: AiUsage): number {
  return millitokensForUsage(modelId, usage) / MILLITOKENS_PER_TOKEN;
}
