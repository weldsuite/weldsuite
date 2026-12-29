/**
 * WeldAgent shared schemas — the personal AI assistant's conversations,
 * messages, user settings, and @-mention search.
 *
 * Shared between the app-api route handlers (`apps/workers/app-api/src/routes/weldagent`)
 * and the platform/mobile domain client (`../domains/weldagent`). Zod 4.
 *
 * Wire shapes intentionally mirror the legacy api-worker envelopes
 * (`{ data }` / `{ data: [] }`, no cursor pagination) so the frontend
 * cutover is a base-URL change, not a response-shape change.
 */

import { z } from 'zod';
import type { WorkVisual } from './chat-visuals';
import { aiChatContextSchema } from './ai';

// ---------------------------------------------------------------------------
// Request schemas (zValidator on the server, input types on the client)
// ---------------------------------------------------------------------------

export const createConversationSchema = z.object({
  name: z.string().optional(),
  moduleKey: z.string().optional(),
  /** Bind the thread to a workspace agent (tools + instructions). */
  agentId: z.string().min(1).max(30).optional(),
});

export const completeTurnSchema = z.object({
  content: z.string().min(1).max(20000),
  /** Override the conversation's bound agent for this turn. */
  agentId: z.string().min(1).max(30).optional(),
  /**
   * When true, block until the assistant reply is persisted.
   * Default false — accept the user message and finish generation in the Worker background.
   */
  wait: z.boolean().optional(),
  /** The user's IANA timezone (e.g. "Europe/Amsterdam"), so the agent schedules in local time. */
  timezone: z.string().min(1).max(64).optional(),
  /** What the person has open next to the chat (a spreadsheet, the cells they selected). */
  context: aiChatContextSchema.optional(),
});

export const updateConversationSchema = z.object({
  name: z.string().optional(),
  isPinned: z.boolean().optional(),
});

export const saveMessageSchema = z.object({
  role: z.enum(['user', 'assistant', 'system']),
  content: z.string(),
  toolInvocations: z.array(z.any()).optional(),
  formState: z.any().optional(),
});

export const weldAgentSettingsSchema = z.object({
  preferredModel: z.string().optional(),
  fallbackModel: z.string().nullable().optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().min(1).max(32768).optional(),
  showToolCalls: z.boolean().optional(),
  autoSendSuggestions: z.boolean().optional(),
  saveConversationHistory: z.boolean().optional(),
  appPermissions: z.record(z.string(), z.boolean()).optional(),
  customInstructions: z.string().max(2000).optional(),
});

export const autoTitleSchema = z.object({
  firstUserMessage: z.string().min(1),
  firstAssistantMessage: z.string().optional(),
});

export type CreateConversationInput = z.infer<typeof createConversationSchema>;
export type CompleteTurnInput = z.infer<typeof completeTurnSchema>;
export type UpdateConversationInput = z.infer<typeof updateConversationSchema>;
export type SaveMessageInput = z.infer<typeof saveMessageSchema>;
export type WeldAgentSettingsInput = z.infer<typeof weldAgentSettingsSchema>;
export type AutoTitleInput = z.infer<typeof autoTitleSchema>;

// ---------------------------------------------------------------------------
// Response row shapes
// ---------------------------------------------------------------------------

export interface ConversationSummary {
  id: string;
  name: string;
  moduleKey: string | null;
  agentId: string | null;
  isPinned: boolean;
  lastMessageAt: string | null;
  messageCount: number;
  createdAt: string;
}

export interface WeldAgentMessageRow {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  toolInvocations?: unknown[] | null;
  formState?: {
    formId?: string;
    formType?: string;
    values?: Record<string, unknown>;
    submitted?: boolean;
  } | null;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export interface WeldAgentSettings {
  id: string;
  userId: string;
  preferredModel: string;
  fallbackModel: string | null;
  temperature: number;
  maxTokens: number;
  showToolCalls: boolean;
  autoSendSuggestions: boolean;
  saveConversationHistory: boolean;
  customInstructions: string;
  appPermissions: Record<string, boolean>;
}

export interface MentionSearchResult {
  id: string;
  type: string;
  label: string;
  description?: string;
  icon: string;
}

export interface AutoTitleResult {
  id: string;
  name: string;
  generated: boolean;
}

export interface CompleteTurnResult {
  /** `accepted` = user message saved, reply still generating in the cloud. */
  status?: 'accepted' | 'completed';
  /** True when the assistant reply is not ready yet. */
  pending?: boolean;
  userMessage: WeldAgentMessageRow;
  assistantMessage?: WeldAgentMessageRow | null;
  creditsUsed?: number;
  success?: boolean;
  error?: string;
}

/** Work an agent made, on Home until its person saw it. */
export interface ReadyWork {
  messageId: string;
  conversationId: string;
  /** Null for the general assistant. */
  agentId: string | null;
  agentName: string | null;
  createdAt: string;
  /** Always with a `finding`. */
  work: WorkVisual;
}

/** `GET /weldagent/ready`. */
export interface AgentReady {
  work: ReadyWork[];
  /** Actions that wait for the person's yes, per agent. */
  approvals: { agentId: string; agentName: string; count: number }[];
}
