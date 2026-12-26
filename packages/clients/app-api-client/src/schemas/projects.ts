import { z } from 'zod';

/**
 * Canonical project statuses, as stored in `projects.status`. `Closed` is set
 * only by the sponsor's close sign-off (`/api/project-close`, FLOW-016).
 */
export const PROJECT_STATUSES = ['Planning', 'Active', 'On Hold', 'Completed', 'Cancelled', 'Closed'] as const;
export type CanonicalProjectStatus = (typeof PROJECT_STATUSES)[number];

const PROJECT_STATUS_BY_KEY: Record<string, CanonicalProjectStatus> = {
  planning: 'Planning',
  active: 'Active',
  onhold: 'On Hold',
  completed: 'Completed',
  cancelled: 'Cancelled',
  canceled: 'Cancelled',
  closed: 'Closed',
};

/**
 * Map any spelling of a project status ("planning", "ON_HOLD", "on-hold", "OnHold")
 * to its canonical stored form ("Planning", "On Hold", ...). Unknown values are
 * returned unchanged so custom statuses keep working.
 */
export function normalizeProjectStatus(value: string): string {
  const key = value.trim().toLowerCase().replace(/[\s_-]+/g, '');
  return PROJECT_STATUS_BY_KEY[key] ?? value;
}

export const createProjectSchema = z.object({
  name: z.string().min(1).max(255),
  description: z.string().optional(),
  status: z.string().max(30).transform(normalizeProjectStatus).optional(),
  /** `null` clears a date. */
  startDate: z.string().nullish(),
  endDate: z.string().nullish(),
  ownerId: z.string().nullish(),
  color: z.string().max(50).optional(),
  icon: z.string().max(100).optional(),
  metadata: z.unknown().optional(),
  /**
   * `{ [slug]: value }` for the workspace's project custom fields (Settings ›
   * Custom Fields › Projects). The full set: a field left out is cleared.
   * Stored in `custom_field_values` only; `projects` has no blob column.
   */
  customFields: z.record(z.string(), z.unknown()).nullable().optional(),
}).passthrough();
export const updateProjectSchema = createProjectSchema.partial();
export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
