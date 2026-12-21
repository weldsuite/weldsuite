/**
 * Staff plan changes (ADR BILL-021), as server functions. The bodies are in
 * `./plan-change.server.ts`.
 */
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import {
  changeWorkspacePlan as changeWorkspacePlanOnServer,
  compWorkspace as compWorkspaceOnServer,
  uncompWorkspace as uncompWorkspaceOnServer,
} from './plan-change.server';

export type { PlanChanged } from './plan-change.server';

const workspaceId = z.string().min(1).max(255);
const reason = z.string().max(4000);

const changeWorkspacePlanFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      workspaceId,
      planId: z.string().min(1).max(255),
      seats: z.number().int(),
      unitAmount: z.number().int(),
      reason,
    }),
  )
  .handler(({ data }) => changeWorkspacePlanOnServer(data));
export const changeWorkspacePlan = (input: Parameters<typeof changeWorkspacePlanOnServer>[0]) =>
  changeWorkspacePlanFn({ data: input });

const compWorkspaceFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      workspaceId,
      planId: z.string().min(1).max(255).nullable(),
      seats: z.number().int().nullable(),
      until: z.string().max(10).nullable(),
      reason,
    }),
  )
  .handler(({ data }) => compWorkspaceOnServer(data));
export const compWorkspace = (input: Parameters<typeof compWorkspaceOnServer>[0]) => compWorkspaceFn({ data: input });

const uncompWorkspaceFn = createServerFn({ method: 'POST' })
  .validator(z.object({ workspaceId, reason }))
  .handler(({ data }) => uncompWorkspaceOnServer(data));
export const uncompWorkspace = (input: Parameters<typeof uncompWorkspaceOnServer>[0]) =>
  uncompWorkspaceFn({ data: input });
