/**
 * What WeldStash's and WeldCommerce's assistants share: what they may do,
 * what they did without asking, and how a question is answered. Mirrors
 * `weldsuite_core_domain::app_assistant` (Rust).
 */

import { z } from 'zod';

export const assistantModeSchema = z.enum(['auto', 'ask']);
/** `auto`: a fixed rule does it; `ask`: it waits for a person. */
export type AssistantMode = z.infer<typeof assistantModeSchema>;

/** What a sentence names, or a cell of a table; `null` when it is not known. */
export type AssistantValue = string | number | null;

/** A thing a fixed rule did. Texts are the client's: `what` and `why` are codes, `params` what their sentences name. */
export interface AssistantDone<What extends string = string, Why extends string = string> {
  id: string;
  what: What;
  why: Why;
  params: Record<string, AssistantValue>;
  entityType: string | null;
  entityId: string | null;
  /** ISO 8601. */
  at: string;
  canUndo: boolean;
  undone: boolean;
}

export interface AssistantDonePage<What extends string = string, Why extends string = string> {
  items: AssistantDone<What, Why>[];
  hasMore: boolean;
  /** How many since yesterday 00:00 in the workspace's time zone. */
  sinceYesterday: number;
}

/** One bar or point of an answer's chart. */
export interface AssistantPoint {
  /** An ISO date (`YYYY-MM-DD`) when the chart is over time, else a name. */
  label: string;
  value: number;
  /** The points the answer is about. */
  marked?: boolean;
}

export interface AssistantChart {
  kind: 'bar' | 'line';
  /** What `value` counts. */
  unit: 'money' | 'pieces' | 'days' | 'orders' | 'percent' | 'minutes';
  currency: string | null;
  points: AssistantPoint[];
}

/** One line of the table under an answer. `values` match the analysis' own columns, in order. */
export interface AssistantAnswerRow {
  id: string;
  name: string;
  detail: string | null;
  values: Array<AssistantValue>;
  marked?: boolean;
}

/**
 * The answer to a question about the business. Every number is computed; the
 * headline is the client's own sentence for `finding` with `params`, and
 * `explanation` is what the model adds in the person's language, from the
 * computed numbers only (`null` without AI).
 */
export interface AssistantAnswer<Analysis extends string = string, Finding extends string = string> {
  analysis: Analysis;
  finding: Finding;
  params: Record<string, AssistantValue>;
  chart: AssistantChart | null;
  figures: Array<{ code: string; value: AssistantValue; unit: AssistantChart['unit'] | 'text'; params?: Record<string, AssistantValue> }>;
  rows: AssistantAnswerRow[];
  explanation: string | null;
  /** Other analyses worth asking for now. */
  next: Analysis[];
}

export const askAssistantSchema = z
  .object({
    /** The person's question; the model picks the analysis for it. */
    question: z.string().trim().min(1).max(500).optional(),
    /** An analysis by name: no model needed. */
    analysis: z.string().max(40).optional(),
    productId: z.string().max(30).optional(),
    /** The language `explanation` is written in. */
    locale: z.string().max(10).optional(),
  })
  .refine((input) => input.question !== undefined || input.analysis !== undefined, { message: 'Ask a question or name an analysis' });
export type AskAssistantInput = z.infer<typeof askAssistantSchema>;

/** What someone's own words to a question mean, by AI. Nothing is done with it until the person presses the answer. */
export interface AssistantReading<How extends string = string> {
  /** The answer it is, or `null` when it is none of them. */
  how: How | null;
  /** Numbers and words the answer takes along (a quantity, a reason). */
  params: Record<string, AssistantValue>;
  /** One short sentence back, in the person's language. */
  reply: string;
}

export const readAnswerSchema = z.object({
  text: z.string().trim().min(1).max(500),
  locale: z.string().max(10).optional(),
});
export type ReadAnswerInput = z.infer<typeof readAnswerSchema>;
