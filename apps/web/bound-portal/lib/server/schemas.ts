/**
 * Server-only: the zod checks of the backend's answers (lib/contract.ts has
 * the contract). An answer that does not match is the portal's problem, not
 * the reader's: it becomes a `network` failure.
 */

import { z } from 'zod'
import type { ConfirmResult, RecipientPage } from '../contract'

const workspaceSchema = z.object({
  name: z.string(),
  logoUrl: z.string().nullish(),
  color: z.string().nullish(),
})

const topicRefSchema = z.object({ id: z.string(), name: z.string() })

const pageSchema = z.object({
  workspace: workspaceSchema,
  email: z.string(),
  locale: z.string().nullish(),
  topic: topicRefSchema.nullish(),
  topics: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      description: z.string().nullish(),
      subscribed: z.boolean(),
    }),
  ),
}) satisfies z.ZodType<RecipientPage>

export const pageResponseSchema = z.object({ data: pageSchema })

export const unsubscribeResponseSchema = z.object({ data: z.object({ status: z.string() }) })

export const confirmResponseSchema = z.object({
  data: z.object({
    status: z.enum(['confirmed', 'expired', 'invalid']),
    workspace: workspaceSchema.nullish(),
    locale: z.string().nullish(),
    topics: z.array(topicRefSchema).default([]),
  }) satisfies z.ZodType<ConfirmResult, unknown>,
})
