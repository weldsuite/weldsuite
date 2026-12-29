/**
 * Model id constants. Nothing here calls a model: every AI call runs in the
 * Rust backend (`rust/crates/ai`, ADR AI-012), which reads the catalog that
 * `pnpm rust:catalogs` exports to `rust/catalogs/ai.json`.
 *
 * What is used:
 *  - `thirdParty.mistral`, `.anthropic` and `.openai`: the ids `catalog.ts`
 *    lists, with their capabilities and task maps.
 *  - `recommended`: its keys are the catalog's tasks (`AI_TASKS`), in order.
 *    Its `free` and `quality` ids are the deleted Cloudflare gateway's
 *    defaults; the backend picks a model through the chosen provider's task
 *    map in `catalog.ts` instead.
 *
 * `workersAi` (`@cf/…`), `thirdParty.google` and the `recommended` ids are
 * left from the gateway, which was deleted with the TypeScript backend (ADR
 * OPS-025). They are in no catalog and no backend calls them.
 */

/** Cloudflare Workers AI ids (`@cf/…`), from the deleted gateway. */
export const workersAi = {
  /** Llama 3.3 70B (fp8, fast) — the free workhorse. Function calling. ~24k ctx. */
  llama70bFast: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  /** Llama 3.1 8B (fast) — cheapest/fastest for lightweight tasks. ~60k ctx. */
  llama8bFast: '@cf/meta/llama-3.1-8b-instruct-fast',
  /** Llama 4 Scout 17B — long context (~131k), multimodal. */
  llama4Scout: '@cf/meta/llama-4-scout-17b-16e-instruct',
  /** Qwen3 30B (fp8) — strong reasoning. ~32k ctx. */
  qwen3: '@cf/qwen/qwen3-30b-a3b-fp8',
  // Embeddings
  /** BGE-M3 — multilingual (100+ langs incl. NL) embeddings. Best for en/nl. */
  embedM3: '@cf/baai/bge-m3',
  /** BGE large EN v1.5 — English embeddings (1024 dims). */
  embedLargeEn: '@cf/baai/bge-large-en-v1.5',
  /** BGE base EN v1.5 — smaller/faster English embeddings (768 dims). */
  embedBaseEn: '@cf/baai/bge-base-en-v1.5',
  // Retrieval + speech
  /** BGE reranker — reorder RAG candidates by relevance. */
  reranker: '@cf/baai/bge-reranker-base',
  /** Whisper large v3 turbo — speech-to-text (transcription). */
  whisper: '@cf/openai/whisper-large-v3-turbo',
  /**
   * TypeSafe Jev — structured evaluation (noul / choice / score). Not a chat
   * model; call via {@link evaluate} in `evaluate.ts`, not `generateText`.
   */
  jev: 'typesafe/jev',
} as const;

/** Provider model ids (`provider/model`). */
export const thirdParty = {
  anthropic: {
    /** The current Sonnet, Opus and Haiku (all 5.5). Sonnet 4.5 retires 2026-11-30; Opus 4.1 retired 2026-08-05. */
    sonnet: 'anthropic/claude-sonnet-5-5',
    opus: 'anthropic/claude-opus-5-5',
    haiku: 'anthropic/claude-haiku-5-5',
    /** Claude 5.5 generation. Sonnet/Opus 5.5 reject non-default temperature. */
    sonnet55: 'anthropic/claude-sonnet-5-5',
    opus55: 'anthropic/claude-opus-5-5',
    haiku55: 'anthropic/claude-haiku-5-5',
  },
  openai: {
    gpt5: 'openai/gpt-5',
    gpt5Mini: 'openai/gpt-5-mini',
    gpt4o: 'openai/gpt-4o',
    embed3Small: 'openai/text-embedding-3-small',
    embed3Large: 'openai/text-embedding-3-large',
  },
  google: {
    flash: 'google-ai-studio/gemini-2.5-flash',
    pro: 'google-ai-studio/gemini-2.5-pro',
  },
  /**
   * Mistral: the EU edition's install provider (ADR AI-012), called directly
   * by the Rust backend (`rust/crates/ai`), never through the gateway. Dated
   * ids, because prices key on the id and the `-latest` aliases move. The
   * task map is `PROVIDER_TASKS.mistral` in `catalog.ts`.
   */
  mistral: {
    /** Mistral Small 4 (26.03). 256k ctx. */
    small: 'mistral/mistral-small-2603',
    /** Mistral Medium 3.5 (26.04): deprecated, retires 2027-04-30; Large 4 replaces it. */
    medium: 'mistral/mistral-medium-3-5',
    /** Mistral Large 4. 1M ctx. */
    large: 'mistral/mistral-large-4-0',
    /**
     * Mistral 5 Nano (public preview since 2026-12-17): high-volume, latency-
     * and cost-sensitive work. 1M ctx. `mistral-5-0-nano`, not the
     * `mistral-5-nano` alias, which moves to the next 5.x.
     */
    nano: 'mistral/mistral-5-0-nano',
    /** Mistral 5 Flash (public preview since 2026-12-17): the default for every chat task. 1M ctx. */
    flash: 'mistral/mistral-5-0-flash',
    /** Mistral OCR 4.1: `POST /v1/ocr`, with document annotations. */
    ocr: 'mistral/mistral-ocr-4-1',
    /** Mistral Embed: 1024 dimensions (the search index's `EMBED_DIMENSIONS`). */
    embed: 'mistral/mistral-embed-2312',
    /** Voxtral Mini Transcribe 3 (public preview): `/v1/audio/transcriptions`. */
    transcribe: 'mistral/voxtral-mini-transcribe-3-0',
    /** Voxtral Mini TTS 3: `/v1/audio/speech`, 39 languages, preset voices. */
    speak: 'mistral/voxtral-mini-tts-3-0',
  },
} as const;

/**
 * The tasks: `catalog.ts` takes its task list (`AI_TASKS`) from these keys, and
 * Rust call sites ask for a task and a tier (`free` or `quality`). The ids are
 * the deleted gateway's per-task defaults and route nothing: the backend uses
 * the chosen provider's task map (`PROVIDER_TASKS` in `catalog.ts`).
 */
export const recommended = {
  /**
   * WeldDesk/WeldMail: ticket & email triage/classification.
   * Prefer {@link workersAi.jev} via `evaluate()` for multi-label inbound
   * auto-labeling; `free`/`quality` remain for chat-style classify paths.
   */
  classify: { free: workersAi.llama8bFast, quality: thirdParty.anthropic.haiku },
  /** Structured yes/no / choice / score decisions (TypeSafe Jev). */
  evaluate: { free: workersAi.jev, quality: workersAi.jev },
  /** Sentiment scoring on conversations. */
  sentiment: { free: workersAi.llama8bFast, quality: thirdParty.anthropic.haiku },
  /** Summarise threads/tickets/meetings (long context on the free tier). */
  summarize: { free: workersAi.llama4Scout, quality: thirdParty.anthropic.sonnet },
  /** en/nl translation (WeldSuite is bilingual). */
  translate: { free: workersAi.llama70bFast, quality: thirdParty.google.flash },
  /** Draft replies / suggested responses. */
  draft: { free: workersAi.llama70bFast, quality: thirdParty.anthropic.sonnet },
  /** WeldDesk Copilot / WeldAgent — agentic tool-calling. */
  copilot: { free: workersAi.llama70bFast, quality: thirdParty.anthropic.sonnet },
  /** Embeddings for search / RAG (WeldKnow, help center) — multilingual. */
  embed: { free: workersAi.embedM3, quality: thirdParty.openai.embed3Small },
  /** Rerank RAG candidates (Workers AI only). */
  rerank: { free: workersAi.reranker, quality: workersAi.reranker },
  /** Speech-to-text — WeldMeet transcripts, WeldCRM call intelligence. */
  transcribe: { free: workersAi.whisper, quality: workersAi.whisper },
  /**
   * Receipt / invoice OCR. `quality` reads PDFs and images; resolve it with
   * `ai.nativeModel()`, since `ai.model()` reduces message content to text.
   */
  ocr: { free: workersAi.llama4Scout, quality: thirdParty.anthropic.haiku55 },
  /** Text-to-speech: WeldCall's voice agent. Mistral only. */
  speak: { free: thirdParty.mistral.speak, quality: thirdParty.mistral.speak },
} as const;

/** Flattened id list (for validation / model-picker UIs). */
export const models = { workersAi, thirdParty, recommended } as const;

type WorkersAiId = (typeof workersAi)[keyof typeof workersAi];
type AnthropicId = (typeof thirdParty.anthropic)[keyof typeof thirdParty.anthropic];
type OpenAiId = (typeof thirdParty.openai)[keyof typeof thirdParty.openai];
type GoogleId = (typeof thirdParty.google)[keyof typeof thirdParty.google];
type MistralId = (typeof thirdParty.mistral)[keyof typeof thirdParty.mistral];

/** Known model ids (autocomplete), but any string is accepted. */
export type ModelId =
  | WorkersAiId
  | AnthropicId
  | OpenAiId
  | GoogleId
  | MistralId
  | (string & {});
