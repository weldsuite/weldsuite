/**
 * WeldPanel ↔ WeldCRM (ADR PANEL-017): which WeldCRM record a tracked user
 * or group belongs with, and the other way round, what a WeldCRM person's
 * users and a company's groups did. Zod 4 inputs, plain interfaces for
 * outputs.
 *
 * A profile's record is the one someone linked it to; else its automatic
 * match (a user: the oldest WeldCRM person with its email, primary or
 * alternate; a group: the company its type's `crmMatchProperty` points at),
 * unless someone turned that match down. A user goes with a WeldCRM person,
 * a group with a WeldCRM company.
 *
 * Routes (all under `/api/panel/crm-links`):
 *
 *   GET    /profile?projectId&kind&groupType&key → PanelCrmProfileLinkDto (`panel_people:read`)
 *   PUT    /profile                              → PanelCrmProfileLinkDto (also `people:update` / `companies:update`)
 *   POST   /profile/reject                       → PanelCrmProfileLinkDto (the same)
 *   DELETE /profile?projectId&kind&groupType&key → 204 (the same)
 *   GET    /people/:crmPersonId                  → PanelCrmPersonActivityDto (`panel_people:read` or `people:read`)
 *   GET    /people/:crmPersonId/usage?timezone   → PanelCrmPersonUsageDto (the same)
 *   GET    /companies/:crmCompanyId?days         → PanelCrmCompanyActivityDto (`panel_people:read` or `companies:read`)
 */

import { z } from 'zod';
import { panelGroupTypeSchema, type PanelSessionRow } from './weldpanel-query';
import type { PanelGroupDto, PanelGroupMemberDto } from './weldpanel-groups';
import type { PanelActivityEvent, PanelPersonDto } from './weldpanel-objects';

const projectId = z.string().min(1).max(30);

/** A tracked user (`person`) or a group. */
export const panelCrmProfileKindSchema = z.enum(['person', 'group']);
export type PanelCrmProfileKind = z.infer<typeof panelCrmProfileKindSchema>;

/** The WeldCRM side: a person for a user, a company for a group. */
export type PanelCrmRecordKind = 'person' | 'company';

const profileFields = {
  projectId,
  kind: panelCrmProfileKindSchema,
  /** The group's type; left out for a user. */
  groupType: panelGroupTypeSchema.optional(),
  /** The user id, or the group key. */
  key: z.string().min(1).max(255),
};

/** Not a control character (below U+0020, or DEL). */
function isPrintable(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0;
  return code >= 0x20 && code !== 0x7f;
}

/** A group names its type, a user has none; a group key has no control characters. */
function checkProfile(value: { kind: PanelCrmProfileKind; groupType?: string; key: string }, ctx: z.RefinementCtx): void {
  if (value.kind === 'group' && value.groupType === undefined) {
    ctx.addIssue({ code: 'custom', path: ['groupType'], message: 'A group needs its type' });
  }
  if (value.kind === 'person' && value.groupType !== undefined) {
    ctx.addIssue({ code: 'custom', path: ['groupType'], message: 'Only a group has a type' });
  }
  if (value.kind === 'group' && ![...value.key].every(isPrintable)) {
    ctx.addIssue({ code: 'custom', path: ['key'], message: 'Not a valid group key' });
  }
}

/** Which profile: `?projectId&kind&groupType&key`. */
export const panelCrmProfileQuerySchema = z.object(profileFields).superRefine(checkProfile);
export type PanelCrmProfileParams = z.input<typeof panelCrmProfileQuerySchema>;

/** Links the profile to a WeldCRM record (`PUT /profile`), or turns its automatic match down (`POST /profile/reject`). */
export const panelCrmLinkSchema = z
  .object({ ...profileFields, crmId: z.string().min(1).max(30) })
  .superRefine(checkProfile);
export type PanelCrmLinkInput = z.input<typeof panelCrmLinkSchema>;

export const panelCrmCompanyActivityQuerySchema = z.object({
  /** Look back this many days for each group's events, members and counts. */
  days: z.coerce.number<number>().int().min(7).max(365).default(30),
});
export type PanelCrmCompanyActivityParams = z.input<typeof panelCrmCompanyActivityQuerySchema>;

/**
 * How a profile came to its record: someone linked it (`manual`), or the
 * automatic match found it by email (a user) or by the group type's match
 * property (a group).
 */
export type PanelCrmLinkSource = 'manual' | 'email' | 'property';

/** A WeldCRM person or company, as the caller may see it. */
export interface PanelCrmRecordDto {
  kind: PanelCrmRecordKind;
  id: string;
  name: string;
  /** A person's email. */
  email: string | null;
  /** A company's website host (`acme.com`). */
  domain: string | null;
}

/** `GET /profile`: the profile's WeldCRM record and how it was found. */
export interface PanelCrmProfileLinkDto {
  /**
   * Null when nothing is linked and nothing matches, or the record is one
   * the caller cannot see in WeldCRM.
   */
  record: PanelCrmRecordDto | null;
  source: PanelCrmLinkSource | null;
  /** The automatic match someone turned down, while it is still the match. */
  rejected: PanelCrmRecordDto | null;
  /** May link, change, unlink or turn down here (`people:update` / `companies:update`). */
  canEdit: boolean;
}

/** A tracked user of a WeldCRM person, in one project. */
export interface PanelCrmPersonProfileDto {
  projectId: string;
  projectName: string;
  source: PanelCrmLinkSource;
  person: PanelPersonDto;
  /** Newest first, page leaves and identity links left out. */
  recentEvents: PanelActivityEvent[];
  /** Recordings, newest first; empty without `panel_recordings:read`. */
  sessions: PanelSessionRow[];
}

/** `GET /people/:crmPersonId`: the person's tracked users across the workspace's projects. */
export interface PanelCrmPersonActivityDto {
  people: PanelCrmPersonProfileDto[];
}

export const panelCrmPersonUsageQuerySchema = z.object({
  /** The IANA time zone the days are cut in. */
  timezone: z.string().min(1).max(64).default('UTC'),
});
export type PanelCrmPersonUsageParams = z.input<typeof panelCrmPersonUsageQuerySchema>;

/** One visit (session) of a tracked user. */
export interface PanelCrmVisitDto {
  sessionId: string;
  startedAt: string;
  durationSeconds: number;
  pageviews: number;
  entryPage: string | null;
  /** Always false without `panel_recordings:read`. */
  hasRecording: boolean;
}

/** How a tracked user of a WeldCRM person used the product, in one project, over the last 26 weeks. */
export interface PanelCrmPersonUsageProfileDto {
  projectId: string;
  projectName: string;
  source: PanelCrmLinkSource;
  person: PanelPersonDto;
  /** The first day covered (`YYYY-MM-DD`): 26 weeks back, or where the plan's retention starts. */
  from: string;
  /** Today. */
  to: string;
  /** The days with activity, oldest first. */
  days: { day: string; events: number }[];
  eventCount: number;
  sessionCount: number;
  /** The most viewed pages (up to 5). */
  topPages: { path: string; count: number }[];
  /** The most used custom events (up to 5). */
  topEvents: { name: string; count: number }[];
  /** Newest first, up to 50. */
  visits: PanelCrmVisitDto[];
}

/** `GET /people/:crmPersonId/usage`, across the workspace's projects. */
export interface PanelCrmPersonUsageDto {
  people: PanelCrmPersonUsageProfileDto[];
}

/** A group of a WeldCRM company, in one project, with its activity. */
export interface PanelCrmCompanyGroupDto {
  projectId: string;
  projectName: string;
  /** The group type's singular name (`Account`). */
  typeName: string;
  source: PanelCrmLinkSource;
  group: PanelGroupDto;
  /** Events in the window that carry the group. */
  eventCount: number;
  /** Distinct people in the window. */
  memberCount: number;
  /** The most recently seen people (up to 10). */
  members: PanelGroupMemberDto[];
  /** Newest first, page leaves and identity links left out (up to 10). */
  recentEvents: PanelActivityEvent[];
}

/** `GET /companies/:crmCompanyId`: the company's groups across the workspace's projects. */
export interface PanelCrmCompanyActivityDto {
  /** The window the counts, members and events cover. */
  days: number;
  groups: PanelCrmCompanyGroupDto[];
}
