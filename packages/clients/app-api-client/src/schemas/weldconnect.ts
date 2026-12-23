import { z } from 'zod';

// ============================================================================
// Shared WeldConnect contracts (SPA + app-api + workflow-worker)
// ============================================================================

export const workflowStatusSchema = z.enum(['draft', 'active', 'paused', 'archived']);

export const triggerCategorySchema = z.enum([
  'schedule',
  'entity_event',
  'integration_event',
  'webhook',
  'manual',
  'api',
  'workflow_complete',
  'feed',
]);

export const filterSchema = z.object({
  field: z.string(),
  operator: z.string(),
  value: z.unknown(),
});

export const scheduleTriggerConfigSchema = z.object({
  type: z.literal('schedule'),
  scheduleType: z.enum(['recurring', 'one_time']).default('recurring'),
  // Required for 'recurring'.
  cronExpression: z.string().min(1).optional(),
  // Required for 'one_time': a naive local datetime (`datetime-local` input value), read in `timezone`.
  executeAt: z.string().optional(),
  timezone: z.string().default('UTC'),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
});

export const entityEventTriggerConfigSchema = z.object({
  type: z.literal('entity_event'),
  entityType: z.string().min(1),
  eventType: z.enum([
    'created',
    'updated',
    'deleted',
    'status_changed',
    'assigned',
    'tagged',
    'priority_changed',
    'sla_breached',
    // The WeldDesk inbox (desk_conversation): open/closed, and an SLA close to its due time.
    'state_changed',
    'sla_warning',
  ]),
  filters: z.array(filterSchema).optional(),
  channels: z.array(z.string()).optional(),
  audience: z.string().optional(),
});

export const integrationEventTriggerConfigSchema = z.object({
  type: z.literal('integration_event'),
  provider: z.string().min(1),
  event: z.string().min(1),
  integrationId: z.string().optional(),
  filters: z.array(filterSchema).optional(),
});

export const webhookTriggerConfigSchema = z.object({
  type: z.literal('webhook'),
  method: z.enum(['GET', 'POST', 'PUT', 'DELETE']).default('POST'),
  headers: z.record(z.string(), z.string()).optional(),
  validateSignature: z.boolean().optional(),
  signatureHeader: z.string().optional(),
});

export const manualTriggerConfigSchema = z.object({
  type: z.literal('manual'),
  inputSchema: z.record(z.string(), z.unknown()).optional(),
});

export const workflowCompleteTriggerConfigSchema = z.object({
  type: z.literal('workflow_complete'),
  sourceWorkflowId: z.string().min(1),
  triggerOn: z.enum(['success', 'failure', 'both']).default('success'),
  passOutput: z.boolean().optional(),
});

/** Which items of a feed start a run: new ones, or ones that changed too. */
export const feedItemsSchema = z.enum(['new', 'new_and_updated']);

/** New items in an RSS or Atom feed. */
export const feedTriggerConfigSchema = z.object({
  type: z.literal('feed'),
  feedUrl: z.string().min(1),
  feedItems: feedItemsSchema.default('new'),
});

export const triggerConfigSchema = z.object({
  id: z.string().min(1),
  type: triggerCategorySchema,
  name: z.string().min(1),
  isEnabled: z.boolean().default(true),
  config: z.union([
    scheduleTriggerConfigSchema,
    entityEventTriggerConfigSchema,
    integrationEventTriggerConfigSchema,
    webhookTriggerConfigSchema,
    manualTriggerConfigSchema,
    workflowCompleteTriggerConfigSchema,
    feedTriggerConfigSchema,
    z.record(z.string(), z.unknown()),
  ]),
});

export const workflowStepSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  order: z.number().optional(),
  config: z.record(z.string(), z.unknown()).prefault({}),
  inputs: z.record(z.string(), z.unknown()).prefault({}),
  outputs: z.record(z.string(), z.unknown()).optional(),
  condition: z
    .object({
      field: z.string(),
      operator: z.string(),
      value: z.unknown(),
    })
    .optional(),
  onError: z
    .object({
      action: z.enum(['stop', 'continue', 'retry', 'goto']),
      retryCount: z.number().optional(),
      gotoStep: z.string().optional(),
    })
    .optional(),
  position: z.object({ x: z.number(), y: z.number() }).optional(),
  timeout: z.number().optional(),
  retryPolicy: z
    .object({
      maxAttempts: z.number(),
      delayMs: z.number(),
      backoffMultiplier: z.number().optional(),
    })
    .optional(),
  continueOnError: z.boolean().optional(),
  parentBranchId: z.string().optional(),
});

export const workflowSettingsSchema = z.object({
  timeout: z.number().optional(),
  maxRetries: z.number().optional(),
  retryDelay: z.number().optional(),
  logLevel: z.enum(['debug', 'info', 'warn', 'error']).optional(),
  notifyOnComplete: z.boolean().optional(),
  notifyOnError: z.boolean().optional(),
  notifyEmails: z.array(z.string()).optional(),
  timezone: z.string().optional(),
  // Per-run credit cap, enforced by the engine before every ai_generate / ai_classify
  // call (apps/workers/workflow-worker/src/engine/actions/ai.ts). Validated so nonsense
  // (0, negatives, fractions) is never saved; null/absent means no cap.
  maxCreditsPerRun: z.number().int().min(1).max(100_000).nullish(),
  // Max concurrent runs (queued/running/waiting_for_input) this workflow may have at
  // once; unset = unlimited. Enforced best-effort by every dispatcher (see
  // @weldsuite/db/lib/workflow-concurrency).
  maxConcurrentRuns: z.number().int().min(1).max(10_000).nullish(),
});

// Known keys are validated (a bad `maxCreditsPerRun` is a 400, not silently kept); unknown keys pass through.
const workflowSettingsInputSchema = workflowSettingsSchema.passthrough();

// ============================================================================
// Workflow Schemas
// ============================================================================

export const createWorkflowSchema = z.object({
  name: z.string().min(1).max(255),
  description: z.string().nullable().optional(),
  status: z.enum(['draft', 'active', 'paused']).default('draft'),
  // Loose at the wire for editor drafts; activate-time validation uses the tight schemas.
  triggers: z.array(z.union([triggerConfigSchema, z.record(z.string(), z.unknown())])).optional(),
  steps: z.array(z.union([workflowStepSchema, z.record(z.string(), z.unknown())])).optional(),
  settings: workflowSettingsInputSchema.optional(),
  tags: z.array(z.string()).optional(),
  folderId: z.string().nullish(),
});

export const updateWorkflowSchema = createWorkflowSchema.partial();

export const listWorkflowsQuery = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number<number>().min(1).max(100).default(25),
  search: z.string().optional(),
  status: workflowStatusSchema.optional(),
  triggerType: z.string().optional(),
  folderId: z.string().optional(),
  tags: z.string().optional(),
  excludeTags: z.string().optional(),
});

export const updateWorkflowStatusSchema = z.object({
  status: workflowStatusSchema,
});

export const triggerWorkflowSchema = z.object({
  testData: z.record(z.string(), z.unknown()).optional(),
  data: z.record(z.string(), z.unknown()).optional(),
  // Test runs only: the trigger type to simulate (default: the workflow's first enabled trigger).
  triggerType: z
    .enum(['manual', 'schedule', 'webhook', 'entity_event', 'integration_event', 'api', 'workflow_complete', 'feed'])
    .optional(),
});

// ============================================================================
// Feed trigger (/workflow-triggers/feeds)
// ============================================================================

/** An item of a feed, as a run receives it (`{{trigger.title}}`, …). */
export const feedItemSchema = z.object({
  itemId: z.string(),
  title: z.string(),
  link: z.string().nullable(),
  text: z.string(),
  author: z.string().nullable(),
  publishedAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
  categories: z.array(z.string()),
});

/** POST /workflow-triggers/feeds/preview */
export const previewFeedSchema = z.object({ url: z.string().min(1).max(2000) });

/**
 * Its answer: what is in the feed (the newest items only), or the code of why
 * it could not be read: `invalid_url`, `unreachable`, `http_status:<status>`,
 * `too_large` or `not_a_feed`.
 */
export const feedPreviewSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    title: z.string(),
    itemCount: z.number(),
    items: z.array(feedItemSchema),
  }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);

/** GET /workflow-triggers/feeds?workflowId= — how the last check of each feed went. */
export const feedStateSchema = z.object({
  triggerId: z.string(),
  url: z.string(),
  lastCheckedAt: z.string().nullable(),
  lastSuccessAt: z.string().nullable(),
  /** A code of `feedPreviewSchema`; null when the last check succeeded. */
  lastError: z.string().nullable(),
});

// ============================================================================
// Execution Schemas
// ============================================================================

export const listExecutionsQuery = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number<number>().min(1).max(100).default(25),
  workflowId: z.string().optional(),
  status: z
    .enum(['queued', 'running', 'completed', 'failed', 'cancelled', 'timeout', 'waiting_for_input', 'skipped'])
    .optional(),
  triggerType: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
});

export const resumeExecutionSchema = z.object({
  stepId: z.string(),
  response: z.record(z.string(), z.unknown()),
});

/** Approve or reject the approval step (`manual_step`) a run is waiting on. */
export const approvalDecisionSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  comment: z.string().max(2000).nullish(),
});

/** GET /workflow-executions/:id/approval — the approval a run waits on, and whether the caller may decide. */
export const pendingApprovalResponseSchema = z.object({
  approval: z
    .object({
      stepId: z.string(),
      title: z.string().nullable(),
      description: z.string().nullable(),
      approverIds: z.array(z.string()),
    })
    .nullable(),
  canDecide: z.boolean(),
});

// ============================================================================
// Template Schemas
// ============================================================================

export const createTemplateSchema = z.object({
  name: z.string().min(1).max(255),
  description: z.string().optional(),
  category: z.string().optional(),
  difficulty: z.enum(['beginner', 'intermediate', 'advanced']).default('beginner'),
  triggers: z.array(z.union([triggerConfigSchema, z.record(z.string(), z.unknown())])).optional(),
  steps: z.array(z.union([workflowStepSchema, z.record(z.string(), z.unknown())])).optional(),
  settings: workflowSettingsInputSchema.optional(),
  tags: z.array(z.string()).optional(),
  icon: z.string().optional(),
  isPremium: z.boolean().optional(),
});

export const updateTemplateSchema = createTemplateSchema.partial();

export const listTemplatesQuery = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number<number>().min(1).max(100).default(25),
  search: z.string().optional(),
  category: z.string().optional(),
  difficulty: z.enum(['beginner', 'intermediate', 'advanced']).optional(),
});

// ============================================================================
// Schedule Schemas
// ============================================================================

export const createScheduleSchema = z.object({
  workflowId: z.string(),
  triggerId: z.string().nullish(),
  name: z.string().min(1).max(255),
  cronExpression: z.string(),
  timezone: z.string().default('UTC'),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  isEnabled: z.boolean().default(true),
});

export const updateScheduleSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  cronExpression: z.string().optional(),
  timezone: z.string().optional(),
  startDate: z.string().nullable().optional(),
  endDate: z.string().nullable().optional(),
  isEnabled: z.boolean().optional(),
});

export const listSchedulesQuery = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number<number>().min(1).max(100).default(25),
  workflowId: z.string().optional(),
  isEnabled: z.coerce.boolean<boolean>().optional(),
});

// ============================================================================
// Variable Schemas
// ============================================================================

/**
 * A variable is read in a workflow as `{{variables.<name>}}`, so its name must
 * be a plain identifier (letters, digits, underscores; not starting with a
 * digit) for the expression to resolve.
 */
export const VARIABLE_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const createVariableSchema = z.object({
  name: z.string().min(1).max(255).regex(VARIABLE_NAME_PATTERN),
  description: z.string().optional(),
  type: z.enum(['string', 'number', 'boolean', 'json']).default('string'),
  value: z.string(),
  isSecret: z.boolean().default(false),
  isGlobal: z.boolean().default(false),
  scope: z.enum(['global', 'workflow', 'execution']).optional(),
  workflowId: z.string().nullish(),
});

export const updateVariableSchema = z.object({
  name: z.string().min(1).max(255).regex(VARIABLE_NAME_PATTERN).optional(),
  description: z.string().optional(),
  type: z.enum(['string', 'number', 'boolean', 'json']).optional(),
  value: z.string().optional(),
});

export const listVariablesQuery = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number<number>().min(1).max(100).default(25),
  search: z.string().optional(),
  workflowId: z.string().optional(),
  scope: z.enum(['global', 'workflow', 'all']).default('all'),
  isSecret: z.coerce.boolean<boolean>().optional(),
});

// ============================================================================
// Webhook Schemas
// ============================================================================

export const createWebhookSchema = z.object({
  workflowId: z.string(),
  triggerId: z.string().nullish(),
  name: z.string().optional(),
  description: z.string().optional(),
  validateSignature: z.boolean().optional(),
  signatureHeader: z.string().optional(),
  allowedMethods: z.array(z.string()).optional(),
  ipWhitelist: z.array(z.string()).optional(),
});

export const updateWebhookSchema = z.object({
  name: z.string().optional(),
  description: z.string().optional(),
  validateSignature: z.boolean().optional(),
  signatureHeader: z.string().optional(),
  allowedMethods: z.array(z.string()).optional(),
  ipWhitelist: z.array(z.string()).optional(),
  isEnabled: z.boolean().optional(),
});

// ============================================================================
// Integration Schemas
// ============================================================================

export const createIntegrationSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  type: z.string(),
  category: z.string().optional(),
  icon: z.string().optional(),
  website: z.string().optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  credentials: z.record(z.string(), z.unknown()).optional(),
  authType: z.string().optional(),
});

export const updateIntegrationSchema = createIntegrationSchema.partial();

// ============================================================================
// Inferred Types
// ============================================================================

export type CreateWorkflowInput = z.infer<typeof createWorkflowSchema>;
export type UpdateWorkflowInput = z.infer<typeof updateWorkflowSchema>;
export type ListWorkflowsQuery = z.infer<typeof listWorkflowsQuery>;
export type TriggerWorkflowInput = z.infer<typeof triggerWorkflowSchema>;
export type ApprovalDecisionInput = z.infer<typeof approvalDecisionSchema>;
export type PendingApprovalResponse = z.infer<typeof pendingApprovalResponseSchema>;
export type FeedItems = z.infer<typeof feedItemsSchema>;
export type FeedPreview = z.infer<typeof feedPreviewSchema>;
export type FeedState = z.infer<typeof feedStateSchema>;
export type WorkflowStep = z.infer<typeof workflowStepSchema>;
export type TriggerConfig = z.infer<typeof triggerConfigSchema>;
export type WorkflowSettings = z.infer<typeof workflowSettingsSchema>;

export type ListExecutionsQuery = z.infer<typeof listExecutionsQuery>;
export type ResumeExecutionInput = z.infer<typeof resumeExecutionSchema>;

export type CreateTemplateInput = z.infer<typeof createTemplateSchema>;
export type UpdateTemplateInput = z.infer<typeof updateTemplateSchema>;
export type ListTemplatesQuery = z.infer<typeof listTemplatesQuery>;

export type CreateScheduleInput = z.infer<typeof createScheduleSchema>;
export type UpdateScheduleInput = z.infer<typeof updateScheduleSchema>;
export type ListSchedulesQuery = z.infer<typeof listSchedulesQuery>;

export type CreateVariableInput = z.infer<typeof createVariableSchema>;
export type UpdateVariableInput = z.infer<typeof updateVariableSchema>;
export type ListVariablesQuery = z.infer<typeof listVariablesQuery>;

export interface Workflow {
  id: string;
  name: string;
  description: string | null;
  status: string;
  triggers: TriggerConfig[];
  steps: WorkflowStep[];
  settings: WorkflowSettings | null;
  tags: string[] | null;
  folderId: string | null;
  createdBy: string | null;
  version: number;
  executionCount: number;
  successCount: number;
  failureCount: number;
  averageExecutionTime: number | null;
  lastExecutedAt: string | null;
  templateId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowExecution {
  id: string;
  workflowId: string;
  workflowVersion: number;
  workflowName: string | null;
  status: string;
  triggeredBy: string | null;
  triggerType: string | null;
  triggerData: Record<string, unknown> | null;
  totalSteps: number;
  currentStepIndex: number;
  startedAt: string | null;
  completedAt: string | null;
  duration: number | null;
  output: Record<string, unknown> | null;
  error: { message: string; stepId?: string; stepName?: string } | null;
  cfWorkflowInstanceId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExecutionStep {
  id: string;
  executionId: string;
  stepId: string;
  stepName: string;
  stepType: string;
  stepIndex: number;
  status: string;
  input: Record<string, unknown> | null;
  output: Record<string, unknown> | null;
  error: { message: string } | null;
  startedAt: string | null;
  completedAt: string | null;
  duration: number | null;
}

export interface WorkflowTemplate {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  difficulty: string;
  triggers: TriggerConfig[];
  steps: WorkflowStep[];
  settings: WorkflowSettings | null;
  tags: string[] | null;
  icon: string | null;
  isPremium: boolean;
  useCount: number;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowSchedule {
  id: string;
  workflowId: string;
  triggerId: string | null;
  name: string | null;
  cronExpression: string;
  timezone: string;
  startDate: string | null;
  endDate: string | null;
  isEnabled: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastRunStatus: string | null;
  totalRuns: number;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowVariable {
  id: string;
  name: string;
  description: string | null;
  type: string;
  value: string;
  isSecret: boolean;
  /** `global` (no workflowId; every workflow sees it) or `workflow`. */
  scope: string;
  workflowId: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DashboardStats {
  workflows: { total: number; active: number; draft: number; paused: number; archived: number };
  executions: { total: number; running: number; completed: number; failed: number; queued: number };
  triggers: { schedules: number; webhooks: number };
}
