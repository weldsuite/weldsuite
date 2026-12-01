import { z } from 'zod';

// ============================================================================
// CRM Pipelines — `/api/pipelines` (object-based catalog).
//
// Backed by `crm_pipelines`. Stage CRUD lives at `/api/pipeline-stages`.
// ============================================================================

export const createPipelineSchema = z.object({
  name: z.string().min(1).max(255),
  // Export/duplicate round-trips a pipeline's own nullable columns (e.g. an
  // unset description) straight back into this schema, so these accept
  // `null` as well as `undefined`, not just a missing field.
  description: z.string().max(1000).nullish(),
  icon: z.string().max(100).nullish(),
  color: z.string().max(50).nullish(),
  template: z.string().max(100).nullish(),
  settings: z.unknown().nullish(),
  isDefault: z.boolean().optional(),
});

export const updatePipelineSchema = createPipelineSchema.partial().extend({
  isArchived: z.boolean().optional(),
});

export const listPipelinesQuery = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number<number>().min(1).max(100).default(50),
  search: z.string().optional(),
  archived: z.enum(['active', 'archived', 'all']).default('active'),
});

export type CreatePipelineInput = z.infer<typeof createPipelineSchema>;
export type UpdatePipelineInput = z.infer<typeof updatePipelineSchema>;
export type ListPipelinesQuery = z.infer<typeof listPipelinesQuery>;

export interface PipelineRow {
  id: string;
  name: string;
  description?: string | null;
  icon?: string | null;
  color?: string | null;
  template?: string | null;
  settings?: unknown;
  isDefault?: boolean | null;
  isArchived?: boolean | null;
  createdAt: string;
  updatedAt: string;
}

/** A `crm_pipelines` row as the routes return it (the `PipelineRow` shape). */
export const pipelineRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullish(),
  icon: z.string().nullish(),
  color: z.string().nullish(),
  template: z.string().nullish(),
  settings: z.unknown(),
  isDefault: z.boolean().nullish(),
  isArchived: z.boolean().nullish(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
