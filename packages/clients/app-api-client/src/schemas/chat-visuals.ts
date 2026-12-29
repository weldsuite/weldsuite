/**
 * Chat visuals — charts, stat tiles, tables, record cards, and lists of
 * tasks, meetings, tickets, emails, invoices, pipeline stages, progress and
 * activity an AI reply can show (ADR AGENT-017). Shared by the agent runtime
 * (the `show_*` tools and the stream marker), the platform and the mobile
 * apps (the renderers).
 *
 * The model never writes markup: it calls a `show_*` tool with a spec, the
 * spec is validated here, and each client draws it with its own components.
 * Colours are never part of a spec (series take the theme's chart colours in
 * order), except an event's calendar colour, which is the calendar's own.
 *
 * A shown visual travels inside the reply text as a marker between two
 * record-separator characters (`\u001evisual:{json}\u001e`), at the place in
 * the reply where the model showed it, the same way `ask_user` questions do
 * (`weldagent-questions.ts`). WeldChat messages carry them in
 * `metadata.visuals` instead (see {@link extractVisuals}).
 */

import { z } from 'zod';
import { searchEntityTypeSchema } from './search';
import { parseAgentQuestion, type AgentQuestion } from './weldagent-questions';
import { parseToolStep, TOOL_STEP_PREFIX, type ReplyToolStep } from './weldagent-tool-steps';

// ============================================================================
// Specs
// ============================================================================

export const CHAT_VISUAL_LIMITS = {
  chartPoints: 200,
  chartSeries: 8,
  stats: 8,
  tableColumns: 12,
  tableRows: 100,
  records: 20,
  recordFields: 4,
  tasks: 20,
  events: 20,
  eventAttendees: 20,
  tickets: 20,
  emails: 20,
  invoices: 20,
  pipelineStages: 12,
  progress: 12,
  activity: 20,
  workPoints: 8,
  workNext: 3,
  workPreviewRows: 6,
  workPreviewColumns: 5,
} as const;

export const visualFormatSchema = z
  .object({
    style: z
      .enum(['number', 'currency', 'percent', 'compact'])
      .describe('number: 1,234.5 · currency: € 1,234 · percent: the value IS the percentage (12.5 → 12.5%) · compact: 1.2K'),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional()
      .describe('ISO 4217 code for style "currency", e.g. "EUR".'),
    decimals: z.number().int().min(0).max(4).optional().describe('Fixed number of decimals.'),
  })
  .describe('How numbers are written.');

export type VisualFormat = z.infer<typeof visualFormatSchema>;

const title = z.string().trim().min(1).max(120);
const optionalTitle = title.optional();
const cellValue = z.union([z.string().max(300), z.number(), z.boolean(), z.null()]);

export const CHART_KINDS = ['bar', 'line', 'area', 'pie', 'donut'] as const;
export type ChartKind = (typeof CHART_KINDS)[number];

const chartFields = {
  kind: z
    .enum(CHART_KINDS)
    .describe('bar: compare categories · line/area: a trend over time · pie/donut: parts of one whole (first series only, ≤ 8 slices).'),
  title: title.describe('What the chart shows, e.g. "Open tickets per status".'),
  description: z.string().trim().max(300).optional().describe('Optional one-line takeaway under the title.'),
  caption: z.string().trim().max(200).optional().describe('Optional source or period, e.g. "Last 30 days".'),
  labels: z
    .array(z.string().max(80))
    .min(1)
    .max(CHAT_VISUAL_LIMITS.chartPoints)
    .describe('The categories along the x axis (or the slices), in order.'),
  series: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(60).describe('Series name, shown in the legend.'),
        values: z
          .array(z.number().nullable())
          .describe('One value per label, in the same order; null for a gap.'),
      }),
    )
    .min(1)
    .max(CHAT_VISUAL_LIMITS.chartSeries),
  stacked: z.boolean().optional().describe('Bar/area: stack the series instead of placing them side by side.'),
  horizontal: z.boolean().optional().describe('Bar: draw the bars horizontally (good for long labels).'),
  format: visualFormatSchema.optional(),
};

const statFields = {
  title: optionalTitle,
  items: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(60),
        value: z.union([z.number(), z.string().max(40)]).describe('A number (formatted with `format`) or a short text.'),
        format: visualFormatSchema.optional(),
        change: z
          .number()
          .optional()
          .describe('Change vs the previous period as a percentage, e.g. 12.5 for +12.5% or -3 for -3%.'),
        changeLabel: z.string().trim().max(60).optional().describe('What the change compares to, e.g. "vs last month".'),
        positiveIsGood: z
          .boolean()
          .optional()
          .describe('False when a rise is bad (costs, churn, open tickets). Defaults to true.'),
      }),
    )
    .min(1)
    .max(CHAT_VISUAL_LIMITS.stats),
};

const tableFields = {
  title: optionalTitle,
  columns: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(60),
        format: visualFormatSchema.optional().describe('For a column of numbers.'),
        align: z.enum(['left', 'right', 'center']).optional(),
      }),
    )
    .min(1)
    .max(CHAT_VISUAL_LIMITS.tableColumns),
  rows: z
    .array(z.array(cellValue))
    .min(1)
    .max(CHAT_VISUAL_LIMITS.tableRows)
    .describe('One array per row, one cell per column in column order.'),
};

const recordFields = {
  title: optionalTitle,
  items: z
    .array(
      z.object({
        entityType: searchEntityTypeSchema.describe('The kind of record, e.g. "ticket", "task", "opportunity".'),
        id: z.string().trim().min(1).max(64).describe('The record id your tools returned.'),
        label: z.string().trim().min(1).max(160).describe('Its name or title.'),
        subtitle: z.string().trim().max(160).optional().describe('One short line, e.g. the company or assignee.'),
        status: z.string().trim().max(40).optional(),
        fields: z
          .array(z.object({ label: z.string().trim().min(1).max(40), value: z.string().trim().max(80) }))
          .max(CHAT_VISUAL_LIMITS.recordFields)
          .optional()
          .describe('Up to 4 key facts, e.g. amount or due date.'),
      }),
    )
    .min(1)
    .max(CHAT_VISUAL_LIMITS.records),
};

export const TASK_PRIORITIES = ['low', 'medium', 'high', 'urgent', 'critical'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

const taskFields = {
  title: optionalTitle,
  items: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(64).describe('The task id list_tasks returned.'),
        number: z.number().int().min(1).optional().describe('The task number list_tasks returned.'),
        title: z.string().trim().min(1).max(300).describe('The task title.'),
        status: z.string().trim().max(30).optional().describe('Its status as list_tasks returned it, e.g. "todo" or "done".'),
        priority: z.enum(TASK_PRIORITIES).optional(),
        dueDate: z.string().trim().max(40).optional().describe('Its due date as list_tasks returned it.'),
        project: z.string().trim().max(120).optional().describe('The name of its project.'),
      }),
    )
    .min(1)
    .max(CHAT_VISUAL_LIMITS.tasks)
    .describe('The tasks in the order you advise doing them.'),
};

const recordId = z.string().trim().min(1).max(64);
const currencyCode = z
  .string()
  .regex(/^[A-Z]{3}$/)
  .describe('ISO 4217 code, e.g. "EUR".');

const eventFields = {
  title: optionalTitle,
  items: z
    .array(
      z.object({
        id: recordId.optional().describe('The event or meeting id your lookup returned.'),
        title: z.string().trim().min(1).max(200).describe('What the event is called.'),
        start: z
          .string()
          .trim()
          .min(1)
          .max(40)
          .describe('When it starts, as your lookup returned it: an ISO date-time, or a date (2026-12-18) for an all-day event.'),
        end: z.string().trim().max(40).optional().describe('When it ends, as an ISO date-time.'),
        allDay: z.boolean().optional(),
        location: z.string().trim().max(200).optional().describe('Where: a room, an address or the meeting app.'),
        joinUrl: z
          .string()
          .trim()
          .max(1000)
          .regex(/^https:\/\/\S+$/)
          .optional()
          .describe('The https link to join an online meeting.'),
        attendees: z
          .array(z.string().trim().min(1).max(80))
          .max(CHAT_VISUAL_LIMITS.eventAttendees)
          .optional()
          .describe('The names of who is invited.'),
        color: z
          .string()
          .regex(/^#[0-9a-fA-F]{6}$/)
          .optional()
          .describe('The colour of its calendar, as your lookup returned it, e.g. "#3b82f6".'),
      }),
    )
    .min(1)
    .max(CHAT_VISUAL_LIMITS.events)
    .describe('The events in time order.'),
};

const ticketFields = {
  title: optionalTitle,
  items: z
    .array(
      z.object({
        id: recordId.describe('The ticket id list_tickets returned.'),
        number: z.number().int().min(1).optional().describe('The ticket number list_tickets returned.'),
        subject: z.string().trim().min(1).max(300).describe('The ticket subject.'),
        status: z.string().trim().max(30).optional().describe('Its state as list_tickets returned it, e.g. "open" or "closed".'),
        priority: z.enum(TASK_PRIORITIES).optional(),
        customer: z.string().trim().max(120).optional().describe('Who asked: the customer name, or the email when there is none.'),
        updatedAt: z.string().trim().max(40).optional().describe('When it last changed, as an ISO date-time.'),
      }),
    )
    .min(1)
    .max(CHAT_VISUAL_LIMITS.tickets)
    .describe('The tickets in the order you advise handling them.'),
};

const emailFields = {
  title: optionalTitle,
  items: z
    .array(
      z.object({
        id: recordId.optional().describe('The message or thread id your lookup returned.'),
        from: z.string().trim().min(1).max(120).describe('The sender name, or the address when there is none.'),
        subject: z.string().trim().max(300).describe('The subject line.'),
        snippet: z.string().trim().max(300).optional().describe('The start of the message.'),
        receivedAt: z.string().trim().max(40).optional().describe('When it arrived, as an ISO date-time.'),
        unread: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(CHAT_VISUAL_LIMITS.emails)
    .describe('The emails in the order you advise reading them.'),
};

const invoiceFields = {
  title: optionalTitle,
  items: z
    .array(
      z.object({
        id: recordId.optional().describe('The invoice id your lookup returned, so the row opens it.'),
        number: z.string().trim().min(1).max(40).describe('The invoice number.'),
        customer: z.string().trim().max(160).optional().describe('Who it is for.'),
        amount: z.number().describe('The amount still due, or the total.'),
        currency: currencyCode.optional(),
        dueDate: z.string().trim().max(40).optional().describe('Its due date as your lookup returned it.'),
        status: z.string().trim().max(30).optional().describe('Its status, e.g. "draft", "sent", "paid" or "overdue".'),
      }),
    )
    .min(1)
    .max(CHAT_VISUAL_LIMITS.invoices),
};

const pipelineFields = {
  title: optionalTitle,
  currency: currencyCode.optional(),
  stages: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(60).describe('The stage name.'),
        count: z.number().int().min(0).describe('How many deals are in it.'),
        amount: z.number().min(0).optional().describe('Their total value.'),
      }),
    )
    .min(1)
    .max(CHAT_VISUAL_LIMITS.pipelineStages)
    .describe('The stages in pipeline order, first to last.'),
};

const progressFields = {
  title: optionalTitle,
  items: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(120).describe('What is progressing, e.g. a project or a goal.'),
        done: z.number().min(0).describe('How much is done, e.g. the completed tasks.'),
        total: z.number().positive().describe('The whole, e.g. all its tasks.'),
        detail: z.string().trim().max(60).optional().describe('One short fact, e.g. "Due 19 Dec".'),
        projectId: recordId.optional().describe('The project id list_projects returned, so the row opens it.'),
      }),
    )
    .min(1)
    .max(CHAT_VISUAL_LIMITS.progress),
};

export const ACTIVITY_KINDS = ['call', 'email', 'meeting', 'note', 'task', 'deal', 'ticket', 'change'] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

const activityFields = {
  title: optionalTitle,
  items: z
    .array(
      z.object({
        kind: z.enum(ACTIVITY_KINDS),
        title: z.string().trim().min(1).max(200).describe('What happened, e.g. "Call with Sanne about the renewal".'),
        at: z.string().trim().min(1).max(40).describe('When, as an ISO date-time.'),
        by: z.string().trim().max(80).optional().describe('Who did it.'),
        detail: z.string().trim().max(300).optional().describe('One line more, e.g. the outcome.'),
      }),
    )
    .min(1)
    .max(CHAT_VISUAL_LIMITS.activity)
    .describe('Newest first.'),
};

export const WORK_KINDS = ['sheet', 'presentation', 'board'] as const;
/** What a piece of work is: a WeldSheets spreadsheet, a WeldSlides presentation or a WeldBoard board. */
export type WorkKind = (typeof WORK_KINDS)[number];

/** `E3` or `B2:C9`: cells in a spreadsheet tab. */
const cellRange = z
  .string()
  .trim()
  .max(32)
  .regex(/^[A-Z]{1,3}[1-9]\d{0,6}(:[A-Z]{1,3}[1-9]\d{0,6})?$/);

const workFields = {
  kind: z.enum(WORK_KINDS).describe('sheet: a spreadsheet · presentation: slides · board: a whiteboard.'),
  id: recordId.describe('The id your tools returned for it.'),
  title: z.string().trim().min(1).max(255).optional().describe('Its name (the tool fills in the current one).'),
  finding: z
    .string()
    .trim()
    .max(160)
    .optional()
    .describe('The one thing that matters in it, as a short sentence, e.g. "Two renewals are at risk".'),
  detail: z.string().trim().max(300).optional().describe('One sentence more on the finding.'),
  points: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(120).describe('What to look at there, e.g. "Nordic Foods pays 18% less".'),
        range: cellRange.optional().describe('Spreadsheet: the cells, e.g. E3 or B2:C9.'),
        tab: z.string().trim().max(200).optional().describe('Spreadsheet: the tab name; default the first tab.'),
        slide: z.number().int().min(1).optional().describe('Presentation: the slide number.'),
      }),
    )
    .max(CHAT_VISUAL_LIMITS.workPoints)
    .optional()
    .describe('The places to walk the user through, in order.'),
  next: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(40).describe('The button, e.g. "Find out why".'),
        prompt: z.string().trim().min(1).max(300).describe('What the user says to you when they press it.'),
      }),
    )
    .max(CHAT_VISUAL_LIMITS.workNext)
    .optional()
    .describe('What you could do next, best first.'),
  // The tool fills in the rest from the item itself; never the model's.
  preview: z.array(z.array(cellValue).max(CHAT_VISUAL_LIMITS.workPreviewColumns)).max(CHAT_VISUAL_LIMITS.workPreviewRows).optional(),
  /** Rows a spreadsheet's first tab uses, or a presentation's slides. */
  size: z.number().int().min(0).optional(),
};

/** What a spreadsheet cell holds, as it is written back: a formula is text starting with `=`. */
const cellInputs = z.array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])));

const workChangeFields = {
  /** Names the change, so a client remembers what the person decided about it. */
  changeId: z.string().min(1).max(100),
  kind: z.literal('sheet'),
  id: recordId,
  title: z.string().max(255).optional(),
  tab: z.string().max(200).optional(),
  range: cellRange,
  /** The cells before and after, when there were few enough to undo it from the chat. */
  before: cellInputs.optional(),
  after: cellInputs.optional(),
  /** The agent added it on its own initiative: the person keeps it or takes it out. */
  proposal: z.boolean().optional(),
};

/** Every value has one entry per label. */
function seriesMatchLabels(spec: { labels: string[]; series: { values: unknown[] }[] }, ctx: z.RefinementCtx) {
  spec.series.forEach((s, i) => {
    if (s.values.length !== spec.labels.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['series', i, 'values'],
        message: `Expected ${spec.labels.length} values (one per label), got ${s.values.length}`,
      });
    }
  });
}

/** Every row has one cell per column. */
function rowsMatchColumns(spec: { columns: unknown[]; rows: unknown[][] }, ctx: z.RefinementCtx) {
  spec.rows.forEach((row, i) => {
    if (row.length !== spec.columns.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['rows', i],
        message: `Expected ${spec.columns.length} cells (one per column), got ${row.length}`,
      });
    }
  });
}

/** Tool input of `show_chart` (the spec without `type`). */
export const showChartInputSchema = z.object(chartFields).superRefine(seriesMatchLabels);
/** Tool input of `show_stats`. */
export const showStatsInputSchema = z.object(statFields);
/** Tool input of `show_table`. */
export const showTableInputSchema = z.object(tableFields).superRefine(rowsMatchColumns);
/** Tool input of `show_records`. */
export const showRecordsInputSchema = z.object(recordFields);
/** Tool input of `show_tasks`. */
export const showTasksInputSchema = z.object(taskFields);
/** Tool input of `show_events`. */
export const showEventsInputSchema = z.object(eventFields);
/** Tool input of `show_tickets`. */
export const showTicketsInputSchema = z.object(ticketFields);
/** Tool input of `show_emails`. */
export const showEmailsInputSchema = z.object(emailFields);
/** Tool input of `show_invoices`. */
export const showInvoicesInputSchema = z.object(invoiceFields);
/** Tool input of `show_pipeline`. */
export const showPipelineInputSchema = z.object(pipelineFields);
/** Tool input of `show_progress`. */
export const showProgressInputSchema = z.object(progressFields);
/** Tool input of `show_activity`. */
export const showActivityInputSchema = z.object(activityFields);
/** Tool input of `show_work`. */
export const showWorkInputSchema = z.object(workFields);

const chartVisualSchema = z.object({ type: z.literal('chart'), ...chartFields });
const statsVisualSchema = z.object({ type: z.literal('stats'), ...statFields });
const tableVisualSchema = z.object({ type: z.literal('table'), ...tableFields });
const recordsVisualSchema = z.object({ type: z.literal('records'), ...recordFields });
const tasksVisualSchema = z.object({ type: z.literal('tasks'), ...taskFields });
const eventsVisualSchema = z.object({ type: z.literal('events'), ...eventFields });
const ticketsVisualSchema = z.object({ type: z.literal('tickets'), ...ticketFields });
const emailsVisualSchema = z.object({ type: z.literal('emails'), ...emailFields });
const invoicesVisualSchema = z.object({ type: z.literal('invoices'), ...invoiceFields });
const pipelineVisualSchema = z.object({ type: z.literal('pipeline'), ...pipelineFields });
const progressVisualSchema = z.object({ type: z.literal('progress'), ...progressFields });
const activityVisualSchema = z.object({ type: z.literal('activity'), ...activityFields });
/** Something in the workspace the agent made or worked on, opened next to the chat. */
const workVisualSchema = z.object({ type: z.literal('work'), ...workFields });
/** Cells the agent changed. No `show_*` tool: the spreadsheet write tool leaves it. */
const workChangeVisualSchema = z.object({ type: z.literal('work-change'), ...workChangeFields });

export const chatVisualSchema = z
  .discriminatedUnion('type', [
    chartVisualSchema,
    statsVisualSchema,
    tableVisualSchema,
    recordsVisualSchema,
    tasksVisualSchema,
    eventsVisualSchema,
    ticketsVisualSchema,
    emailsVisualSchema,
    invoicesVisualSchema,
    pipelineVisualSchema,
    progressVisualSchema,
    activityVisualSchema,
    workVisualSchema,
    workChangeVisualSchema,
  ])
  .superRefine((spec, ctx) => {
    if (spec.type === 'chart') seriesMatchLabels(spec, ctx);
    if (spec.type === 'table') rowsMatchColumns(spec, ctx);
  });

export type ChatVisual = z.infer<typeof chatVisualSchema>;
export type ChatVisualType = ChatVisual['type'];
export type ChartVisual = Extract<ChatVisual, { type: 'chart' }>;
export type StatsVisual = Extract<ChatVisual, { type: 'stats' }>;
export type TableVisual = Extract<ChatVisual, { type: 'table' }>;
export type RecordsVisual = Extract<ChatVisual, { type: 'records' }>;
export type TasksVisual = Extract<ChatVisual, { type: 'tasks' }>;
export type EventsVisual = Extract<ChatVisual, { type: 'events' }>;
export type TicketsVisual = Extract<ChatVisual, { type: 'tickets' }>;
export type EmailsVisual = Extract<ChatVisual, { type: 'emails' }>;
export type InvoicesVisual = Extract<ChatVisual, { type: 'invoices' }>;
export type PipelineVisual = Extract<ChatVisual, { type: 'pipeline' }>;
export type ProgressVisual = Extract<ChatVisual, { type: 'progress' }>;
export type ActivityVisual = Extract<ChatVisual, { type: 'activity' }>;
export type WorkVisual = Extract<ChatVisual, { type: 'work' }>;
export type WorkChangeVisual = Extract<ChatVisual, { type: 'work-change' }>;
export type WorkPoint = NonNullable<WorkVisual['points']>[number];
export type WorkNext = NonNullable<WorkVisual['next']>[number];
export type StatItem = StatsVisual['items'][number];
export type RecordItem = RecordsVisual['items'][number];
export type TaskItem = TasksVisual['items'][number];
export type EventItem = EventsVisual['items'][number];
export type TicketItem = TicketsVisual['items'][number];
export type EmailItem = EmailsVisual['items'][number];
export type InvoiceItem = InvoicesVisual['items'][number];
export type PipelineStage = PipelineVisual['stages'][number];
export type ProgressItem = ProgressVisual['items'][number];
export type ActivityItem = ActivityVisual['items'][number];
export type TableCell = TableVisual['rows'][number][number];

/** Validate a spec, or null. */
export function parseChatVisual(value: unknown): ChatVisual | null {
  const parsed = chatVisualSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

// ============================================================================
// Tools
// ============================================================================

export const SHOW_VISUAL_TOOLS = {
  show_chart: 'chart',
  show_stats: 'stats',
  show_table: 'table',
  show_records: 'records',
  show_tasks: 'tasks',
  show_events: 'events',
  show_tickets: 'tickets',
  show_emails: 'emails',
  show_invoices: 'invoices',
  show_pipeline: 'pipeline',
  show_progress: 'progress',
  show_activity: 'activity',
  show_work: 'work',
} as const satisfies Record<string, ChatVisualType>;

export type ShowVisualToolName = keyof typeof SHOW_VISUAL_TOOLS;

const SHOW_VISUAL_TOOL_NAMES: ReadonlySet<string> = new Set(Object.keys(SHOW_VISUAL_TOOLS));

export function isShowVisualTool(name: string): name is ShowVisualToolName {
  return SHOW_VISUAL_TOOL_NAMES.has(name);
}

/** The visual a `show_*` tool call shows, or null when the name or the args do not fit. */
export function visualFromToolCall(name: string, args: unknown): ChatVisual | null {
  if (!isShowVisualTool(name) || !args || typeof args !== 'object' || Array.isArray(args)) return null;
  return parseChatVisual({ ...(args as Record<string, unknown>), type: SHOW_VISUAL_TOOLS[name] });
}

// ============================================================================
// Markers
// ============================================================================

const MARKER = '\u001e';
const VISUAL_PREFIX = 'visual:';
const ASK_PREFIX = 'ask:';

/** Inline form of a visual in a reply. */
export function encodeVisualMarker(visual: ChatVisual): string {
  return `${MARKER}${VISUAL_PREFIX}${JSON.stringify(visual)}${MARKER}`;
}

export type ReplyPart =
  | { kind: 'text'; text: string }
  | { kind: 'visual'; visual: ChatVisual }
  /** Tools the reply used one after another at this place (see weldagent-tool-steps.ts). */
  | { kind: 'tools'; steps: ReplyToolStep[] }
  /** A visual still streaming in: drawn as a placeholder until it is complete. */
  | { kind: 'pending-visual' };

export interface ReplyParts {
  parts: ReplyPart[];
  /** `ask_user` questions carried in the reply (see weldagent-questions.ts). */
  questions: AgentQuestion[];
}

function tidy(text: string): string {
  return text.replace(/\n{3,}/g, '\n\n').trim();
}

/** The JSON after a marker's prefix, or undefined when it does not parse. */
function markerJson(body: string, prefix: string): unknown {
  try {
    return JSON.parse(body.slice(prefix.length));
  } catch {
    return undefined;
  }
}

type MarkerContent = { visual: ChatVisual } | { question: AgentQuestion } | { step: ReplyToolStep };

/** What one complete marker carries: a visual, a question, a tool step, or nothing (malformed or unknown). */
function readMarker(body: string): MarkerContent | null {
  if (body.startsWith(VISUAL_PREFIX)) {
    const visual = parseChatVisual(markerJson(body, VISUAL_PREFIX));
    return visual ? { visual } : null;
  }
  if (body.startsWith(ASK_PREFIX)) {
    const question = parseAgentQuestion(markerJson(body, ASK_PREFIX));
    return question ? { question } : null;
  }
  if (body.startsWith(TOOL_STEP_PREFIX)) {
    const step = parseToolStep(markerJson(body, TOOL_STEP_PREFIX));
    return step ? { step } : null;
  }
  return null;
}

/** A tool's outcome replaces its `running` step; any other step joins the tools just before it. */
function addToolStep(parts: ReplyPart[], step: ReplyToolStep): void {
  if (step.state !== 'running') {
    for (const part of parts) {
      if (part.kind !== 'tools') continue;
      const started = part.steps.findIndex((s) => s.id === step.id && s.state === 'running');
      if (started >= 0) {
        part.steps[started] = step;
        return;
      }
    }
  }
  const last = parts.at(-1);
  if (last?.kind === 'tools') last.steps.push(step);
  else parts.push({ kind: 'tools', steps: [step] });
}

/** Whether a marker cut off mid-stream is (or may still become) a visual. */
function isPendingVisual(body: string): boolean {
  return body.length > 0 && (body.startsWith(VISUAL_PREFIX) || VISUAL_PREFIX.startsWith(body));
}

/**
 * Split a reply into its text and the visuals, questions and tool steps it
 * carries, in reply order. A malformed marker is dropped; a visual whose
 * marker has not finished streaming becomes a `pending-visual` part (a
 * question or step still streaming is just left out).
 */
export function splitReplyParts(raw: string): ReplyParts {
  const parts: ReplyPart[] = [];
  const questions: AgentQuestion[] = [];
  const pushText = (text: string) => {
    const clean = tidy(text);
    if (clean) parts.push({ kind: 'text', text: clean });
  };
  let rest = raw;
  let start = rest.indexOf(MARKER);
  while (start >= 0) {
    pushText(rest.slice(0, start));
    const end = rest.indexOf(MARKER, start + 1);
    if (end < 0) {
      if (isPendingVisual(rest.slice(start + 1))) parts.push({ kind: 'pending-visual' });
      return { parts, questions };
    }
    const carried = readMarker(rest.slice(start + 1, end));
    if (carried) {
      if ('visual' in carried) parts.push({ kind: 'visual', visual: carried.visual });
      else if ('step' in carried) addToolStep(parts, carried.step);
      else questions.push(carried.question);
    }
    rest = rest.slice(end + 1);
    start = rest.indexOf(MARKER);
  }
  pushText(rest);
  return { parts, questions };
}

/** Whether a reply carries any marker at all (cheap check before splitting). */
export function hasReplyMarkers(raw: string): boolean {
  return raw.includes(MARKER);
}

/**
 * A reply's text with every marker taken out, and the visuals it showed, for
 * places that keep the two apart (a WeldChat message: text in `content`,
 * specs in `metadata.visuals`).
 */
export function extractVisuals(raw: string): { text: string; visuals: ChatVisual[] } {
  if (!hasReplyMarkers(raw)) return { text: raw.trim(), visuals: [] };
  const { parts } = splitReplyParts(raw);
  const texts: string[] = [];
  const visuals: ChatVisual[] = [];
  for (const part of parts) {
    if (part.kind === 'text') texts.push(part.text);
    else if (part.kind === 'visual') visuals.push(part.visual);
  }
  return { text: texts.join('\n\n'), visuals };
}

/**
 * The visuals on a WeldChat message (`metadata.visuals`), each validated; an
 * entry that does not parse is left out.
 */
export function readVisualsMetadata(metadata: unknown): ChatVisual[] {
  if (!metadata || typeof metadata !== 'object') return [];
  const raw = (metadata as { visuals?: unknown }).visuals;
  if (!Array.isArray(raw)) return [];
  return raw.map(parseChatVisual).filter((visual): visual is ChatVisual => visual !== null);
}

const KIND_NAME: Record<ChatVisualType, string> = {
  chart: 'Chart',
  stats: 'Figures',
  table: 'Table',
  records: 'Records',
  tasks: 'Tasks',
  events: 'Events',
  tickets: 'Tickets',
  emails: 'Emails',
  invoices: 'Invoices',
  pipeline: 'Pipeline',
  progress: 'Progress',
  activity: 'Activity',
  work: 'Work',
  'work-change': 'Changed',
};

const WORK_KIND_NAME: Record<WorkKind, string> = {
  sheet: 'Spreadsheet',
  presentation: 'Presentation',
  board: 'Board',
};

/** What a visual is called in one word. */
function kindName(visual: ChatVisual): string {
  return visual.type === 'work' ? WORK_KIND_NAME[visual.kind] : KIND_NAME[visual.type];
}

/**
 * Stable React keys for labels that may repeat (two bars called "Other"): each
 * label, with a counter after the ones that came before.
 */
export function uniqueKeys(labels: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return labels.map((label) => {
    const count = (seen.get(label) ?? 0) + 1;
    seen.set(label, count);
    return count === 1 ? label : `${label}\u0001${count}`;
  });
}

/** Cells with their tab: `Renewals!E3`, or `E3` without one. */
function cellsName(at: { tab?: string; range?: string }): string {
  return [at.tab, at.range].filter(Boolean).join('!');
}

/** A visual's title, or its first label when it has none. */
export function visualTitle(visual: ChatVisual): string {
  if (visual.title && visual.type !== 'work-change') return visual.title;
  switch (visual.type) {
    case 'work-change':
      return cellsName(visual);
    case 'stats':
      return visual.items.map((item) => item.label).join(', ');
    case 'table':
      return visual.columns.map((column) => column.label).join(', ');
    case 'records':
      return visual.items.map((item) => item.label).join(', ');
    case 'tasks':
    case 'events':
    case 'activity':
      return visual.items.map((item) => item.title).join(', ');
    case 'tickets':
    case 'emails':
      return visual.items.map((item) => item.subject).join(', ');
    case 'invoices':
      return visual.items.map((item) => item.number).join(', ');
    case 'pipeline':
      return visual.stages.map((stage) => stage.name).join(', ');
    case 'progress':
      return visual.items.map((item) => item.label).join(', ');
    default:
      return '';
  }
}

/** One line naming a visual: `[Chart: Open tickets per status]`. */
export function visualSummaryLine(visual: ChatVisual): string {
  const name = visualTitle(visual).slice(0, 120);
  return name ? `[${kindName(visual)}: ${name}]` : `[${kindName(visual)}]`;
}

const DATA_TEXT_LIMIT = 1500;

function cellText(value: TableCell | undefined): string {
  if (value === null || value === undefined) return '';
  return String(value);
}

/** One chart series as text: `Tickets: Open 12, Solved 30`. */
function seriesText(labels: string[], series: ChartVisual['series'][number]): string {
  const points = labels.map((label, i) => `${label} ${series.values[i] ?? '-'}`);
  return `${series.name}: ${points.join(', ')}`;
}

/** One stat as text: `Revenue 1200 (+12.5%)`. */
function statText(item: StatItem): string {
  if (item.change === undefined) return `${item.label} ${item.value}`;
  const sign = item.change > 0 ? '+' : '';
  return `${item.label} ${item.value} (${sign}${item.change}%)`;
}

/** One record as text: `ticket tkt_1 "Login fails" (Open)`. */
function recordText(item: RecordItem): string {
  const base = `${item.entityType} ${item.id} "${item.label}"`;
  return item.status ? `${base} (${item.status})` : base;
}

/** One task as text: `task tsk_1 #1042 "Send the quote" (todo, urgent, due 2026-12-16)`. */
function taskText(item: TaskItem): string {
  const number = item.number === undefined ? '' : ` #${item.number}`;
  const facts = [item.status, item.priority, item.dueDate ? `due ${item.dueDate}` : undefined].filter(Boolean);
  const base = `task ${item.id}${number} "${item.title}"`;
  return facts.length > 0 ? `${base} (${facts.join(', ')})` : base;
}

/** `base (fact, fact)`, or `base` without facts. */
function withFacts(base: string, facts: Array<string | number | undefined>): string {
  const shown = facts.filter((fact) => fact !== undefined && fact !== '');
  return shown.length > 0 ? `${base} (${shown.join(', ')})` : base;
}

/** One event as text: `event evt_1 "Weekly sync" (2026-12-17T10:30 – 2026-12-17T11:00, WeldMeet)`. */
function eventText(item: EventItem): string {
  const id = item.id ? ` ${item.id}` : '';
  return withFacts(`event${id} "${item.title}"`, [eventWhen(item), item.location]);
}

/** When an event is: `start all day`, `start – end`, or the start alone. */
function eventWhen(item: EventItem): string {
  if (item.allDay) return `${item.start} all day`;
  return item.end ? `${item.start} – ${item.end}` : item.start;
}

/** One ticket as text: `ticket tkt_1 #1042 "Printer jammed" (open, urgent, Acme BV)`. */
function ticketText(item: TicketItem): string {
  const number = item.number === undefined ? '' : ` #${item.number}`;
  return withFacts(`ticket ${item.id}${number} "${item.subject}"`, [item.status, item.priority, item.customer]);
}

/** One email as text: `email from Sanne Bakker "Quote" (2026-12-17T09:12, unread)`. */
function emailText(item: EmailItem): string {
  return withFacts(`email from ${item.from} "${item.subject}"`, [item.receivedAt, item.unread ? 'unread' : undefined]);
}

/** One invoice as text: `invoice INV-014 "Acme BV" 1250 EUR (overdue, due 2026-12-01)`. */
function invoiceText(item: InvoiceItem): string {
  const customer = item.customer ? ` "${item.customer}"` : '';
  const amount = item.currency ? `${item.amount} ${item.currency}` : `${item.amount}`;
  return withFacts(`invoice ${item.number}${customer} ${amount}`, [item.status, item.dueDate ? `due ${item.dueDate}` : undefined]);
}

/** One pipeline stage as text: `Proposal 4 deals 48000 EUR`. */
function stageText(stage: PipelineStage, currency: string | undefined): string {
  return `${stage.name} ${stage.count} deals${stageAmount(stage.amount, currency)}`;
}

/** A stage's value after its deals: ` 48000 EUR`, ` 48000` without a currency, or nothing. */
function stageAmount(amount: number | undefined, currency: string | undefined): string {
  if (amount === undefined) return '';
  return currency ? ` ${amount} ${currency}` : ` ${amount}`;
}

/** One progress bar as text: `Website relaunch 12/40 (Due 19 Dec)`. */
function progressText(item: ProgressItem): string {
  return withFacts(`${item.label} ${item.done}/${item.total}`, [item.detail]);
}

/** One activity as text: `call 2026-12-16T14:00 "Call with Sanne" (Daniel)`. */
function activityText(item: ActivityItem): string {
  return withFacts(`${item.kind} ${item.at} "${item.title}"`, [item.by]);
}

/** A piece of work as text: `sheet sht_1 "Two renewals are at risk" (E3 Nordic Foods pays 18% less)`. */
function workText(visual: WorkVisual): string {
  const finding = visual.finding ? ` "${visual.finding}"` : '';
  const points = visual.points?.map((p) => [cellsName(p) || (p.slide ? `slide ${p.slide}` : ''), p.label].filter(Boolean).join(' '));
  return withFacts(`${visual.kind} ${visual.id}${finding}`, points ?? []);
}

/** A visual's data as compact text the model can read back next turn. */
function visualDataText(visual: ChatVisual): string {
  switch (visual.type) {
    case 'chart':
      return visual.series.map((s) => seriesText(visual.labels, s)).join('; ');
    case 'stats':
      return visual.items.map(statText).join(', ');
    case 'table':
      return [visual.columns.map((c) => c.label).join(' | '), ...visual.rows.map((row) => row.map(cellText).join(' | '))].join(
        '\n',
      );
    case 'records':
      return visual.items.map(recordText).join(', ');
    case 'tasks':
      return visual.items.map(taskText).join(', ');
    case 'events':
      return visual.items.map(eventText).join(', ');
    case 'tickets':
      return visual.items.map(ticketText).join(', ');
    case 'emails':
      return visual.items.map(emailText).join(', ');
    case 'invoices':
      return visual.items.map(invoiceText).join(', ');
    case 'pipeline':
      return visual.stages.map((stage) => stageText(stage, visual.currency)).join(', ');
    case 'progress':
      return visual.items.map(progressText).join(', ');
    case 'activity':
      return visual.items.map(activityText).join(', ');
    case 'work':
      return workText(visual);
    case 'work-change':
      return `spreadsheet ${visual.id}`;
    default:
      return '';
  }
}

/** One visual as text: its summary line, or with `detail: 'data'` the line plus its numbers. */
export function visualToPlainText(visual: ChatVisual, options: { detail?: 'title' | 'data' } = {}): string {
  const line = visualSummaryLine(visual);
  if (options.detail !== 'data') return line;
  const data = visualDataText(visual);
  const clipped = data.length > DATA_TEXT_LIMIT ? `${data.slice(0, DATA_TEXT_LIMIT)}…` : data;
  return `${line.slice(0, -1)} — shown to the user: ${clipped}]`;
}

/**
 * A reply as plain text, for every place that cannot draw visuals: push
 * previews, run summaries (`detail: 'title'`, the default: one line per
 * visual), and the history sent back to the model (`detail: 'data'`: the
 * line plus the visual's numbers, so a follow-up about it can be answered).
 * Questions become the line `questionMarkersToText` writes; tool steps are
 * left out.
 */
export function replyToPlainText(raw: string, options: { detail?: 'title' | 'data' } = {}): string {
  if (!hasReplyMarkers(raw)) return raw;
  const { parts, questions } = splitReplyParts(raw);
  const lines: string[] = [];
  for (const part of parts) {
    if (part.kind === 'text') lines.push(dropCellLinks(part.text));
    else if (part.kind === 'visual') lines.push(visualToPlainText(part.visual, options));
  }
  for (const q of questions) {
    lines.push(`[Asked the user: ${q.question} Options: ${q.options.map((o) => o.label).join(' / ')}]`);
  }
  return lines.join('\n\n');
}

// ============================================================================
// Work: cells an answer points at
// ============================================================================

/** A place in a spreadsheet an answer points at. */
export interface CellRef {
  tab?: string;
  range: string;
}

/**
 * The cells a link in an answer points at: `[€ 3,200](#E3)`, or
 * `(#Renewals!B2:C9)` on a named tab. Null for any other link.
 */
export function cellRefFromHref(href: string | undefined): CellRef | null {
  if (!href?.startsWith('#')) return null;
  let target = href.slice(1);
  try {
    target = decodeURIComponent(target);
  } catch {
    return null;
  }
  const split = target.lastIndexOf('!');
  const range = cellRange.safeParse(target.slice(split + 1));
  if (!range.success) return null;
  return split > 0 ? { tab: target.slice(0, split), range: range.data } : { range: range.data };
}

const CELL_LINK = /\[([^[\]\n]{1,500})\]\((#[^()\n]{1,300})\)/g;

/** An answer without its links to cells, for a place that cannot point at them. */
export function dropCellLinks(text: string): string {
  return text.replace(CELL_LINK, (link, label: string, href: string) => (cellRefFromHref(href) ? label : link));
}

/** An answer whose links to cells are valid Markdown: a tab name may have spaces (`#Q1 plan!B2`). */
export function encodeCellLinks(text: string): string {
  return text.replace(CELL_LINK, (link, label: string, href: string) =>
    cellRefFromHref(href) ? `[${label}](#${encodeURIComponent(decodeURIComponent(href.slice(1)))})` : link,
  );
}

/** The work a reply showed, in order, each item once with its latest spec. */
export function shownWork(visuals: readonly ChatVisual[]): WorkVisual[] {
  const byId = new Map<string, WorkVisual>();
  for (const visual of visuals) {
    if (visual.type === 'work') byId.set(`${visual.kind}:${visual.id}`, visual);
  }
  return [...byId.values()];
}

// ============================================================================
// CSV
// ============================================================================

export interface VisualCsvHeaders {
  label: string;
  value: string;
  change: string;
  type: string;
  status: string;
  details: string;
  id: string;
  number: string;
  priority: string;
  due: string;
  project: string;
  start: string;
  end: string;
  location: string;
  people: string;
  subject: string;
  customer: string;
  updated: string;
  from: string;
  received: string;
  amount: string;
  currency: string;
  stage: string;
  deals: string;
  done: string;
  total: string;
  when: string;
  by: string;
}

const DEFAULT_CSV_HEADERS: VisualCsvHeaders = {
  label: 'Label',
  value: 'Value',
  change: 'Change (%)',
  type: 'Type',
  status: 'Status',
  details: 'Details',
  id: 'Id',
  number: 'Number',
  priority: 'Priority',
  due: 'Due',
  project: 'Project',
  start: 'Start',
  end: 'End',
  location: 'Location',
  people: 'People',
  subject: 'Subject',
  customer: 'Customer',
  updated: 'Updated',
  from: 'From',
  received: 'Received',
  amount: 'Amount',
  currency: 'Currency',
  stage: 'Stage',
  deals: 'Deals',
  done: 'Done',
  total: 'Total',
  when: 'When',
  by: 'By',
};

/** Text a spreadsheet would read as a formula (`=HYPERLINK(…)`, `+cmd|…`, `@SUM(…)`). */
const FORMULA_START = /^[=+\-@\t\r]/;

/** One cell of a visual's data as it is exported. */
export type VisualCell = string | number | boolean | null;

function csvCell(value: VisualCell | undefined): string {
  if (value === null || value === undefined) return '';
  const raw = String(value);
  // Cell text comes from the model, which copies workspace data outsiders can
  // write (ticket subjects, lead names): never let Excel or Sheets run it.
  // Numbers stay as they are, so negative numbers still export as numbers.
  const text = typeof value === 'string' && FORMULA_START.test(raw) ? `'${raw}` : raw;
  return /[",\n\r;]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** The rows of a visual's data, header first (raw values, not formatted). */
export function visualToRows(visual: ChatVisual, headers: Partial<VisualCsvHeaders> = {}): VisualCell[][] {
  const h = { ...DEFAULT_CSV_HEADERS, ...headers };
  switch (visual.type) {
    case 'chart':
      return [
        [h.label, ...visual.series.map((s) => s.name)],
        ...visual.labels.map((label, i) => [label, ...visual.series.map((s) => s.values[i] ?? null)]),
      ];
    case 'stats':
      return [[h.label, h.value, h.change], ...visual.items.map((item) => [item.label, item.value, item.change ?? null])];
    case 'table':
      return [visual.columns.map((c) => c.label), ...visual.rows];
    case 'records':
      return [
        [h.label, h.type, h.status, h.details, h.id],
        ...visual.items.map((item) => [
          item.label,
          item.entityType,
          item.status ?? null,
          [item.subtitle, ...(item.fields ?? []).map((f) => `${f.label}: ${f.value}`)].filter(Boolean).join(' · '),
          item.id,
        ]),
      ];
    case 'tasks':
      return [
        [h.number, h.label, h.status, h.priority, h.due, h.project, h.id],
        ...visual.items.map((item) => [
          item.number ?? null,
          item.title,
          item.status ?? null,
          item.priority ?? null,
          item.dueDate ?? null,
          item.project ?? null,
          item.id,
        ]),
      ];
    case 'events':
      return [
        [h.label, h.start, h.end, h.location, h.people, h.id],
        ...visual.items.map((item) => [
          item.title,
          item.start,
          item.end ?? null,
          item.location ?? null,
          item.attendees?.join(', ') ?? null,
          item.id ?? null,
        ]),
      ];
    case 'tickets':
      return [
        [h.number, h.subject, h.status, h.priority, h.customer, h.updated, h.id],
        ...visual.items.map((item) => [
          item.number ?? null,
          item.subject,
          item.status ?? null,
          item.priority ?? null,
          item.customer ?? null,
          item.updatedAt ?? null,
          item.id,
        ]),
      ];
    case 'emails':
      return [
        [h.from, h.subject, h.received, h.details],
        ...visual.items.map((item) => [item.from, item.subject, item.receivedAt ?? null, item.snippet ?? null]),
      ];
    case 'invoices':
      return [
        [h.number, h.customer, h.amount, h.currency, h.due, h.status, h.id],
        ...visual.items.map((item) => [
          item.number,
          item.customer ?? null,
          item.amount,
          item.currency ?? null,
          item.dueDate ?? null,
          item.status ?? null,
          item.id ?? null,
        ]),
      ];
    case 'pipeline':
      return [
        [h.stage, h.deals, h.amount, h.currency],
        ...visual.stages.map((stage) => [stage.name, stage.count, stage.amount ?? null, visual.currency ?? null]),
      ];
    case 'progress':
      return [
        [h.label, h.done, h.total, h.details],
        ...visual.items.map((item) => [item.label, item.done, item.total, item.detail ?? null]),
      ];
    case 'activity':
      return [
        [h.when, h.type, h.label, h.by, h.details],
        ...visual.items.map((item) => [item.at, item.kind, item.title, item.by ?? null, item.detail ?? null]),
      ];
    default:
      return [];
  }
}

/** A visual's data as CSV (RFC 4180 quoting, CRLF line ends). */
export function visualToCsv(visual: ChatVisual, headers: Partial<VisualCsvHeaders> = {}): string {
  return visualToRows(visual, headers)
    .map((row) => row.map(csvCell).join(','))
    .join('\r\n');
}

/** A file name for a visual's download, from its title. */
export function visualFileName(visual: ChatVisual, extension: string): string {
  const base =
    visualTitle(visual)
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .slice(0, 60) || visual.type;
  return `${base}.${extension}`;
}

// ============================================================================
// Formatting (shared by the web and mobile renderers)
// ============================================================================

const numberFormats = new Map<string, Intl.NumberFormat>();

function numberFormat(locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  let formatter = numberFormats.get(key);
  if (!formatter) {
    try {
      formatter = new Intl.NumberFormat(locale, options);
    } catch {
      // An unknown currency code, locale or option: plain numbers rather than a crash.
      formatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
    }
    numberFormats.set(key, formatter);
  }
  return formatter;
}

function numberOptions(format: VisualFormat | undefined, compact: boolean): Intl.NumberFormatOptions {
  const digits =
    format?.decimals === undefined
      ? {}
      : { minimumFractionDigits: format.decimals, maximumFractionDigits: format.decimals };
  const shortened: Intl.NumberFormatOptions = { notation: 'compact', maximumFractionDigits: 1 };
  switch (format?.style) {
    case 'currency':
      if (!format.currency) return { maximumFractionDigits: 2, ...digits };
      return { style: 'currency', currency: format.currency, ...(compact ? shortened : digits) };
    case 'percent':
      // The value is the percentage itself (12.5 → 12.5%).
      return { maximumFractionDigits: 1, ...digits };
    case 'compact':
      return shortened;
    default:
      return compact ? shortened : { maximumFractionDigits: 2, ...digits };
  }
}

/** A number the way its spec asks, in `locale`; `compact` shortens it for axis ticks. */
export function formatVisualNumber(
  value: number,
  format: VisualFormat | undefined,
  locale: string,
  { compact = false }: { compact?: boolean } = {},
): string {
  const text = numberFormat(locale, numberOptions(format, compact)).format(value);
  return format?.style === 'percent' ? `${text}%` : text;
}

/** A stat or cell: numbers through {@link formatVisualNumber}, text as is, empty as ''. */
export function formatVisualValue(value: TableCell | undefined, format: VisualFormat | undefined, locale: string): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return formatVisualNumber(value, format, locale);
  if (typeof value === 'boolean') return value ? '✓' : '–';
  return value;
}

/** A change as a signed percentage: "+12.5%", "-3%". */
export function formatVisualChange(change: number, locale: string): string {
  return `${numberFormat(locale, { maximumFractionDigits: 1, signDisplay: 'exceptZero' }).format(change)}%`;
}

/** Order two cells: numbers by value, text by `locale`, empty cells last. */
export function compareVisualCells(a: TableCell | undefined, b: TableCell | undefined, locale: string): number {
  const emptyA = a === null || a === undefined || a === '';
  const emptyB = b === null || b === undefined || b === '';
  if (emptyA || emptyB) return Number(emptyA) - Number(emptyB);
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), locale, { numeric: true, sensitivity: 'base' });
}
