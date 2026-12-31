/**
 * WeldKnow "AI first": `/api/knowledge/assistant/*` (Rust only,
 * `rust/modules/know/src/assistant`, ADR KNOW-007). Answers from the pages
 * with where they come from, what somebody tells it once, the questions only a
 * person can settle, and what it did and may do. Every answer is `{ data }`;
 * moments are ISO 8601.
 */

import { z } from 'zod';
import type { AssistantDone, AssistantMode } from './app-assistant';
import { assistantModeSchema } from './app-assistant';

// ── What I may do ───────────────────────────────────────────────────────────

export const KNOW_TASKS = ['answerTeam', 'keepFacts', 'changePages', 'writePages'] as const;
export type KnowTask = (typeof KNOW_TASKS)[number];
export const KNOW_AREAS = ['work', 'customers', 'office'] as const;
export type KnowArea = (typeof KNOW_AREAS)[number];

/** What a teamspace's pages may be used for. */
export interface KnowSpaceUse {
  id: string;
  name: string;
  icon: string | null;
  visibility: 'open' | 'closed' | 'private';
  memberCount: number;
  pageCount: number;
  /** Answers to the team, for who may open the page. */
  team: boolean;
  /** Mail drafts and the phone: customers hear what is on it. */
  customers: boolean;
}

export interface KnowAssistantSettings {
  tasks: Record<KnowTask, AssistantMode>;
  people: Record<KnowArea, string[]>;
  /** After so many days a colleague's question comes back to who asked. */
  fallbackDays: number;
  spaces: KnowSpaceUse[];
}

export const updateKnowAssistantSettingsSchema = z.object({
  tasks: z.partialRecord(z.enum(KNOW_TASKS), assistantModeSchema).optional(),
  people: z.partialRecord(z.enum(KNOW_AREAS), z.array(z.string()).max(20)).optional(),
  fallbackDays: z.number().int().min(0).max(30).optional(),
  spaces: z.record(z.string(), z.object({ team: z.boolean(), customers: z.boolean() })).optional(),
});
export type UpdateKnowAssistantSettingsInput = z.infer<typeof updateKnowAssistantSettingsSchema>;

// ── Questions ───────────────────────────────────────────────────────────────

/**
 * - `change`: something said a page is out of date
 * - `conflict`: two pages say something different; only a person decides
 * - `draft`: a page the assistant wrote from finished work
 * - `gap`: somebody asked and no page says it
 * - `tell`: what somebody told it, as the changes it makes
 */
export type KnowQuestionKind = 'change' | 'conflict' | 'draft' | 'gap' | 'tell';

/** Where something was read. */
export interface KnowSource {
  /** App code, for the icon. */
  app: string;
  title: string;
  at: string | null;
  url: string | null;
  /** The words that say it. */
  quote: string | null;
}

/** One line of a page: `before` becomes `after`; without `before` the line is new. */
export interface KnowEdit {
  pageId: string;
  title: string;
  icon: string | null;
  updatedAt: string;
  editedBy: string | null;
  before: string | null;
  after: string | null;
  canWrite: boolean;
}

export interface KnowNewPage {
  title: string;
  spaceId: string;
  spaceName: string | null;
  /** Markdown, without the title. */
  body: string;
}

export interface KnowQuestion {
  id: string;
  status: 'open' | 'answered' | 'dropped';
  kind: KnowQuestionKind;
  text: string;
  area: KnowArea | null;
  sources: KnowSource[];
  /** Of a conflict: the first puts what page A says on page B, the second the other way round. */
  edits: KnowEdit[];
  page: KnowNewPage | null;
  /** Who wants to know, when it is not the person asked. */
  askedBy: string | null;
  /** Who is asked. */
  userId: string;
  at: string;
  outcome: { how: string; by: string; at: string; pageId: string | null; seen: boolean } | null;
  /** Only on one question by id: whether the pages still say what it starts from. */
  current?: boolean;
}

export const answerKnowQuestionSchema = z.object({
  how: z.enum(['yes', 'no', 'a', 'b', 'words', 'later', 'ask', 'seen']),
  /** `words`: what they said. */
  text: z.string().trim().min(1).max(2000).optional(),
  /** `ask`: who is asked instead. */
  to: z.string().optional(),
  /** `yes`: only these pages. */
  pages: z.array(z.string()).optional(),
  /** `yes` to a new page: another teamspace than proposed. */
  spaceId: z.string().optional(),
  locale: z.string().max(10).optional(),
});
export type AnswerKnowQuestionInput = z.infer<typeof answerKnowQuestionSchema>;

export interface KnowAnswerResult {
  id: string;
  status: KnowQuestion['status'];
  /** The rows of the Done list that take it back. */
  doneIds: string[];
  pageId: string | null;
}

/** Their own words to a `gap` or `draft` come back as the page they make, to read first. */
export type KnowAnswerResponse = KnowAnswerResult | KnowQuestion;

export function isKnowQuestion(answer: KnowAnswerResponse): answer is KnowQuestion {
  return 'kind' in answer;
}

export const askColleagueSchema = z.object({
  question: z.string().trim().min(1).max(500),
  /** Without it the question is the caller's own, to answer themselves. */
  to: z.string().optional(),
});
export type AskColleagueInput = z.infer<typeof askColleagueSchema>;

export const tellKnowSchema = z.object({
  text: z.string().trim().min(1).max(2000),
  locale: z.string().max(10).optional(),
});
export type TellKnowInput = z.infer<typeof tellKnowSchema>;

// ── Answers ─────────────────────────────────────────────────────────────────

export const askKnowSchema = z.object({
  question: z.string().trim().min(1).max(1000),
  locale: z.string().max(10).optional(),
});
export type AskKnowInput = z.infer<typeof askKnowSchema>;

/** A page an answer comes from, or that is about the words searched for. */
export interface KnowPageSource {
  pageId: string;
  title: string;
  icon: string | null;
  spaceId: string;
  spaceName: string | null;
  /** Who made the page. */
  keeper: string | null;
  updatedAt: string;
  /** The lines of it that say it. */
  passage: string | null;
}

export interface KnowAnswer {
  /** They told something instead of asking: hand the words to `tell`. */
  telling: boolean;
  /** False: no page says it. `sources` are then the closest pages. */
  answered: boolean;
  /** The assistant may not write answers here, so there are only the pages. */
  pagesOnly: boolean;
  /** The answer in order, each part with the places in `sources` it comes from. */
  parts: Array<{ text: string; sources: number[] }>;
  sources: KnowPageSource[];
  /** Something useful to do with the answer, for WeldAgent. */
  next: { label: string; prompt: string } | null;
  /** Who may know, most likely first. */
  people: string[];
}

// ── Today and the first day ─────────────────────────────────────────────────

export type KnowDoneWhat = 'fact_updated' | 'page_changed' | 'page_written';
/** The app it was read in, or how it was decided. */
export type KnowDoneWhy = 'profile' | 'told' | 'answer' | 'weldmeet' | 'weldflow' | 'welddesk' | 'weldmail';
export type KnowDone = AssistantDone<KnowDoneWhat, KnowDoneWhy>;

/** The last seven days, over the whole team; never who asked what. */
export interface KnowAnswerCounts {
  answered: number;
  unanswered: number;
  pages: number;
}

export interface KnowDonePage {
  items: KnowDone[];
  hasMore: boolean;
  answers: KnowAnswerCounts;
}

export interface KnowToday {
  answers: KnowAnswerCounts;
  questions: KnowQuestion[];
  /** Answers colleagues gave to what the caller asked them. */
  told: KnowQuestion[];
  /** A page of the caller's that nobody looked at for half a year. */
  check: { pageId: string; title: string; line: string | null; at: string } | null;
  done: KnowDone[];
  /** No page says anything yet: the first day. */
  empty: boolean;
  /** Time to look for what is new (`POST /look`). */
  lookDue: boolean;
}

export interface KnowLook {
  looked: boolean;
  /** New questions for the caller. */
  found: number;
  changed: number;
}

export const KNOW_READ_IN = ['projects', 'meetings', 'tickets', 'mail'] as const;
export type KnowReadInSource = (typeof KNOW_READ_IN)[number];
export const readInSchema = z.object({
  sources: z.array(z.enum(KNOW_READ_IN)).min(1),
  locale: z.string().max(10).optional(),
});
export type ReadInInput = z.infer<typeof readInSchema>;

export interface KnowReadIn {
  /** How many projects, meetings, tickets and mails were read. */
  read: number;
  /** The pages made from them, each a question. */
  questions: KnowQuestion[];
}
