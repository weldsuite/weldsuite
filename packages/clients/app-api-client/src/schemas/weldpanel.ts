/**
 * WeldPanel — the contract between the Rust `panel` module and the platform. Zod 4.
 *
 * Phase 1 (weldsuite-documentation/plans/weldpanel.md): projects, their token and settings, and
 * the install check. Reports, recordings and people build on the same module.
 *
 * The enums and the settings shape mirror
 * `packages/core/db/src/schema/weldpanel.ts`; keep them in step.
 */

import { z } from 'zod';

// Query specs and results, and the saved objects, people, recordings and the rest of phases 2-7.
export * from './weldpanel-query';
export * from './weldpanel-objects';

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const PANEL_PROJECT_KINDS = ['website', 'app'] as const;
export type PanelProjectKind = (typeof PANEL_PROJECT_KINDS)[number];

export const PANEL_PROJECT_STATUSES = ['active', 'paused'] as const;
export type PanelProjectStatus = (typeof PANEL_PROJECT_STATUSES)[number];

export const PANEL_MASKING_LEVELS = ['strict', 'balanced', 'relaxed'] as const;
export type PanelMaskingLevel = (typeof PANEL_MASKING_LEVELS)[number];

export const PANEL_CONSENT_MODES = ['required', 'none'] as const;
export type PanelConsentMode = (typeof PANEL_CONSENT_MODES)[number];

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

/** A bare host (`example.com`, `shop.example.com`, `*.example.com`); no scheme, path or port. */
export const panelDomainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^(\*\.)?([a-z0-9-]+\.)+[a-z]{2,}$|^localhost$/, 'Enter a host like example.com');

/** A path pattern (`/admin/*`, `/checkout/success`); `*` matches any characters. */
export const panelUrlPatternSchema = z.string().trim().min(1).max(200).regex(/^\//, 'Start with /');

export const panelSettingsSchema = z.object({
  autocapture: z.boolean(),
  maskingLevel: z.enum(PANEL_MASKING_LEVELS),
  consentMode: z.enum(PANEL_CONSENT_MODES),
  recordingSampleRate: z.number().min(0).max(1),
  excludedUrls: z.array(panelUrlPatternSchema).max(50),
  ipFilters: z.array(z.string().trim().min(1).max(64)).max(50),
  /** Visits by bots are kept out of every report and listed apart. */
  botFilter: z.boolean(),
  aiEnabled: z.boolean(),
});
export type PanelSettings = z.infer<typeof panelSettingsSchema>;

export const createPanelProjectSchema = z.object({
  name: z.string().trim().min(1).max(255),
  kind: z.enum(PANEL_PROJECT_KINDS).default('website'),
  allowedDomains: z.array(panelDomainSchema).max(20).default([]),
});
export type CreatePanelProjectInput = z.input<typeof createPanelProjectSchema>;

/** Name and domains: `panel_projects:update`. */
export const updatePanelProjectSchema = z
  .object({
    name: z.string().trim().min(1).max(255),
    kind: z.enum(PANEL_PROJECT_KINDS),
    allowedDomains: z.array(panelDomainSchema).max(20),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });
export type UpdatePanelProjectInput = z.input<typeof updatePanelProjectSchema>;

/** Collector and privacy settings, and pausing: `panel_projects:manage`. */
export const updatePanelProjectSettingsSchema = z
  .object({
    status: z.enum(PANEL_PROJECT_STATUSES),
    settings: panelSettingsSchema.partial(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });
export type UpdatePanelProjectSettingsInput = z.input<typeof updatePanelProjectSettingsSchema>;

/** Marks a visitor as a bot, or as not one, by hand; null takes the mark back. `panel_projects:manage`. */
export const setPanelBotMarkSchema = z.object({
  /** An anonymous id or a user id. */
  visitorId: z.string().min(1).max(255),
  mark: z.enum(['bot', 'not_bot']).nullable(),
});
export type SetPanelBotMarkInput = z.input<typeof setPanelBotMarkSchema>;

// ---------------------------------------------------------------------------
// Outputs
// ---------------------------------------------------------------------------

export interface PanelProjectDto {
  id: string;
  name: string;
  kind: PanelProjectKind;
  status: PanelProjectStatus;
  /** Public project token (`wpk_…`). Shown to anyone who can read the project: it can only send data. */
  token: string;
  allowedDomains: string[];
  settings: PanelSettings;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
}

/** A visitor marked by hand: `bot: false` means "not a bot". */
export interface PanelBotMark {
  id: string;
  bot: boolean;
  at: string;
}

/** The install panel: snippets for this project and whether events have arrived. */
export interface PanelInstallInfo {
  projectId: string;
  token: string;
  /** Collector origin for this install (`PANEL_COLLECTOR_URL`), e.g. `https://app.weldsuite.eu`. */
  collectorUrl: string;
  /**
   * Ready to paste before `</head>`: a one-line stub that queues calls made
   * before the SDK loads, then `<script async src="…/s.js" data-project="wpk_…">`.
   */
  scriptSnippet: string;
  /** npm usage for apps that bundle the SDK. */
  npmSnippet: string;
  /** Last event the collector accepted (within a few minutes), or null if none yet. */
  lastEventAt: string | null;
  /** `receiving` when an event arrived in the last 24 hours. */
  status: 'waiting' | 'receiving';
}

// ---------------------------------------------------------------------------
// Output schemas (the shapes above, for response checks)
// ---------------------------------------------------------------------------

export const panelProjectDtoSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(PANEL_PROJECT_KINDS),
  status: z.enum(PANEL_PROJECT_STATUSES),
  token: z.string(),
  allowedDomains: z.array(z.string()),
  settings: panelSettingsSchema,
  createdByUserId: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const panelInstallInfoSchema = z.object({
  projectId: z.string(),
  token: z.string(),
  collectorUrl: z.string(),
  scriptSnippet: z.string(),
  npmSnippet: z.string(),
  lastEventAt: z.string().nullable(),
  status: z.enum(['waiting', 'receiving']),
});
