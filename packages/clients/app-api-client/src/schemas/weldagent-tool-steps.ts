/**
 * WeldAgent tool steps: what a streamed reply (`/api/ai/chat/stream`) shows of
 * the tools it uses, as they run.
 *
 * Each step travels inside the reply text as a marker between two
 * record-separator characters (`\u001etool:{json}\u001e`), the same way visuals
 * and questions do (`chat-visuals.ts`, `weldagent-questions.ts`): once when the
 * tool starts (`running`) and again, with the same id, when it is done. The
 * server writes them in `rust/modules/agent/src/tool_steps.rs`. Stored agent
 * turns keep their steps in `toolInvocations` instead.
 */

import { z } from 'zod';

export const replyToolStepSchema = z.object({
  /** The model's id of the call: the outcome replaces the `running` step with it. */
  id: z.string(),
  /** The tool's name (`list_tasks`); for a workspace lookup, the tool it called. */
  name: z.string().min(1),
  /** `waiting`: nothing ran yet, the action needs the person's approval first. */
  state: z.enum(['running', 'done', 'failed', 'waiting']),
  /** What it was asked, when that is worth showing: a search's words. */
  detail: z.string().optional(),
});

export type ReplyToolStep = z.infer<typeof replyToolStepSchema>;

/** Validate a marker's payload into a step, or null. */
export function parseToolStep(value: unknown): ReplyToolStep | null {
  const parsed = replyToolStepSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

const MARKER = '\u001e';
export const TOOL_STEP_PREFIX = 'tool:';

/** Inline form of a tool step in a streamed reply. */
export function encodeToolStepMarker(step: ReplyToolStep): string {
  return `${MARKER}${TOOL_STEP_PREFIX}${JSON.stringify(step)}${MARKER}`;
}
