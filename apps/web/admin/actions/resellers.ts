/**
 * The resellers' writes, as server functions.
 * The bodies are in `./resellers.server.ts`.
 */
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import {
  addReseller as addOnServer,
  approveCollecting as approveOnServer,
  setResellerShare as setShareOnServer,
  suspendReseller as suspendOnServer,
} from './resellers.server';

const text = z.string().max(2000);

const addFn = createServerFn({ method: 'POST' })
  .validator(z.object({ name: text, owner: text, country: text, keep: text, reason: text }))
  .handler(({ data }) => addOnServer(data));
export const addReseller = (input: Parameters<typeof addOnServer>[0]) => addFn({ data: input });

const setShareFn = createServerFn({ method: 'POST' })
  .validator(z.object({ id: text, keep: text, reason: text }))
  .handler(({ data }) => setShareOnServer(data));
export const setResellerShare = (input: Parameters<typeof setShareOnServer>[0]) => setShareFn({ data: input });

const suspendFn = createServerFn({ method: 'POST' })
  .validator(z.object({ id: text, suspend: z.boolean(), reason: text }))
  .handler(({ data }) => suspendOnServer(data));
export const suspendReseller = (input: Parameters<typeof suspendOnServer>[0]) => suspendFn({ data: input });

const approveFn = createServerFn({ method: 'POST' })
  .validator(z.object({ id: text, reason: text }))
  .handler(({ data }) => approveOnServer(data));
export const approveCollecting = (input: Parameters<typeof approveOnServer>[0]) => approveFn({ data: input });
