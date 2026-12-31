import { describe, expect, it } from "vitest";

import {
  MODEL_PRICES,
  creditsForUsage,
  millitokensForUsage,
  providerCostUsd,
} from "./billing-rates.js";
import {
  AI_CAPABILITIES,
  AI_FEATURES,
  AI_MODELS,
  AI_PROVIDERS,
  AI_TASKS,
  PROVIDER_TASKS,
  TASK_NEEDS,
  aiFeature,
  aiModel,
  featureNeeds,
  modelHas,
  taskModel,
} from "./catalog.js";
import { recommended } from "./models.js";

describe("AI catalog", () => {
  it("lists every task of `recommended`", () => {
    expect(AI_TASKS).toEqual(Object.keys(recommended));
    expect(Object.keys(TASK_NEEDS).sort()).toEqual([...AI_TASKS].sort());
  });

  it("gives every model a provider of the catalog, a known capability and a price", () => {
    const providers = new Set(AI_PROVIDERS.map((p) => p.id));
    for (const model of AI_MODELS) {
      expect(providers.has(model.provider), model.id).toBe(true);
      expect(model.id.startsWith(`${model.provider}/`), model.id).toBe(true);
      for (const capability of model.capabilities)
        expect(AI_CAPABILITIES).toContain(capability);
      expect(MODEL_PRICES[model.id], model.id).toBeDefined();
    }
  });

  it("maps tasks only to catalog models of the same provider that can do the task", () => {
    for (const [provider, tasks] of Object.entries(PROVIDER_TASKS)) {
      for (const [task, models] of Object.entries(tasks)) {
        for (const id of [models.free, models.quality]) {
          const model = aiModel(id);
          expect(model?.provider, `${provider}.${task}`).toBe(provider);
          expect(
            modelHas(id, TASK_NEEDS[task as keyof typeof TASK_NEEDS]),
            `${provider}.${task} → ${id}`,
          ).toBe(true);
          expect(
            model?.retires,
            `${provider}.${task} uses a retiring model`,
          ).toBeNull();
        }
      }
    }
  });

  it("serves every task but rerank on Mistral, and embeddings and speech only there", () => {
    for (const task of AI_TASKS) {
      expect(taskModel("mistral", task, "free") !== null, task).toBe(
        task !== "rerank",
      );
    }
    for (const provider of ["anthropic", "openai", "compat"] as const) {
      expect(taskModel(provider, "embed", "free")).toBeNull();
      expect(taskModel(provider, "transcribe", "quality")).toBeNull();
      expect(taskModel(provider, "speak", "free")).toBeNull();
    }
  });

  it("uses Mistral 5 Flash for every Mistral chat task", () => {
    for (const task of ["classify", "evaluate", "sentiment", "translate", "summarize", "draft", "copilot"] as const) {
      for (const tier of ["free", "quality"] as const) {
        expect(taskModel("mistral", task, tier), `${task} ${tier}`).toBe("mistral/mistral-5-0-flash");
      }
    }
  });

  it("uses Claude 5.5 and GPT-5 for the opt-in providers", () => {
    expect(taskModel("anthropic", "draft", "quality")).toBe(
      "anthropic/claude-opus-5-5",
    );
    expect(taskModel("anthropic", "classify", "free")).toBe(
      "anthropic/claude-haiku-5-5",
    );
    expect(taskModel("anthropic", "summarize", "free")).toBe(
      "anthropic/claude-sonnet-5-5",
    );
    expect(taskModel("openai", "classify", "quality")).toBe(
      "openai/gpt-5-mini",
    );
    expect(taskModel("openai", "copilot", "quality")).toBe("openai/gpt-5");
  });

  it("lists the plan's features, the fixed ones not overridable", () => {
    expect(AI_FEATURES.map((f) => f.id)).toEqual([
      "mail",
      "desk-translate",
      "forms",
      "board",
      "slides",
      "connect",
      "books-ocr",
      "books",
      "stash",
      "know",
      "commerce",
      "files",
      "data",
      "search",
      "reach",
      "merge",
      "meet",
      "chat",
      "call",
      "assistant",
      "agents",
      "search-index",
      "reach-warmup",
      "mail-review",
    ]);
    expect(AI_FEATURES.filter((f) => !f.overridable).map((f) => f.id)).toEqual([
      "search-index",
      "reach-warmup",
      "mail-review",
    ]);
    for (const feature of AI_FEATURES) {
      expect(feature.tasks.length, feature.id).toBeGreaterThan(0);
      for (const task of feature.tasks) expect(AI_TASKS).toContain(task);
    }
  });

  it("needs file input for books-ocr: Mistral OCR and the Claude/GPT models have it", () => {
    const needs = featureNeeds("books-ocr", "ocr");
    expect(needs).toEqual(["file_input"]);
    expect(modelHas("mistral/mistral-ocr-4-1", needs)).toBe(true);
    expect(modelHas("anthropic/claude-sonnet-5-5", needs)).toBe(true);
    expect(modelHas("openai/gpt-5", needs)).toBe(true);
    expect(modelHas("mistral/mistral-embed-2312", needs)).toBe(false);
  });

  it("needs tools for the assistant, and a chat model for chat tasks", () => {
    expect(featureNeeds("assistant", "copilot").sort()).toEqual([
      "stream",
      "tools",
    ]);
    expect(
      modelHas("mistral/mistral-ocr-4-1", featureNeeds("mail", "draft")),
    ).toBe(false);
    expect(
      modelHas("mistral/mistral-large-4-0", featureNeeds("mail", "draft")),
    ).toBe(true);
    expect(aiFeature("search-index").tasks).toEqual(["embed"]);
  });

  it("offers Mistral 5 Nano and Flash as EU chat models with a 1M context", () => {
    for (const id of ["mistral/mistral-5-0-nano", "mistral/mistral-5-0-flash"]) {
      const model = aiModel(id);
      expect(model?.provider, id).toBe("mistral");
      expect(model?.context, id).toBe(1_000_000);
      expect(model?.retires, id).toBeNull();
      expect(modelHas(id, featureNeeds("assistant", "copilot")), id).toBe(true);
      expect(modelHas(id, featureNeeds("mail", "draft")), id).toBe(true);
      expect(modelHas(id, ["computer_use"]), id).toBe(false);
    }
  });
});

describe("page and minute prices", () => {
  it("prices Mistral OCR per page, more with annotations", () => {
    expect(
      providerCostUsd("mistral/mistral-ocr-4-1", { pages: 10 }),
    ).toBeCloseTo(0.04, 10);
    expect(
      providerCostUsd("mistral/mistral-ocr-4-1", {
        pages: 10,
        annotatedPages: 10,
      }),
    ).toBeCloseTo(0.05, 10);
    expect(creditsForUsage("mistral/mistral-ocr-4-1", { pages: 10 })).toBe(10);
    expect(millitokensForUsage("mistral/mistral-ocr-4-1", { pages: 10 })).toBe(10_000);
  });

  it("charges a small call its price in thousandths of a token, with no minimum", () => {
    // One page of OCR is $0.004: 1,000 millitokens, one token.
    expect(millitokensForUsage("mistral/mistral-ocr-4-1", { pages: 1 })).toBe(1000);
    expect(creditsForUsage("mistral/mistral-ocr-4-1", { pages: 1 })).toBe(1);
    // A few tokens on a small model cost far less than a token.
    const small = creditsForUsage("mistral/mistral-small-2603", { inputTokens: 100, outputTokens: 10 });
    expect(small).toBeGreaterThan(0);
    expect(small).toBeLessThan(1);
    expect(millitokensForUsage("mistral/mistral-small-2603", {})).toBe(0);
  });

  it("prices Voxtral per minute of audio", () => {
    expect(
      providerCostUsd("mistral/voxtral-mini-transcribe-3-0", {
        audioSeconds: 600,
      }),
    ).toBeCloseTo(0.035, 10);
  });

  it("prices speech per character", () => {
    expect(
      providerCostUsd("mistral/voxtral-mini-tts-3-0", { inputTokens: 1000 }),
    ).toBeCloseTo(0.013, 10);
  });

  it("leaves token-priced models' cost alone, pages or not", () => {
    const usage = { inputTokens: 1000, outputTokens: 500 };
    const tokens = providerCostUsd("anthropic/claude-sonnet-5-5", usage);
    expect(tokens).toBe((1000 / 1_000_000) * 2 + (500 / 1_000_000) * 10);
    expect(
      providerCostUsd("anthropic/claude-sonnet-5-5", {
        ...usage,
        pages: 3,
        audioSeconds: 60,
      }),
    ).toBe(tokens);
    expect(
      providerCostUsd("mistral/mistral-small-2603", {
        inputTokens: 1_000_000,
        outputTokens: 1_000_000,
      }),
    ).toBeCloseTo(0.75, 10);
  });

  it("prices Mistral 5 Nano and Flash at their list prices", () => {
    const million = { inputTokens: 1_000_000, outputTokens: 1_000_000 };
    expect(providerCostUsd("mistral/mistral-5-0-nano", million)).toBeCloseTo(0.405, 10);
    expect(providerCostUsd("mistral/mistral-5-0-flash", million)).toBeCloseTo(0.81, 10);
  });
});
