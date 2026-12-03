/**
 * `/api/mail-groups` — backed by `mail_groups`.
 *
 * A group address (info@…) delivers each message into the mailboxes of its
 * members, all mail accounts of this workspace. Members may send as the group
 * (`fromAddress` on send, reply, forward, draft and scheduled requests) when
 * `allowSendAs` is on.
 */

import { z } from 'zod';

const groupBaseFields = {
  name: z.string().trim().min(1).max(255),
  email: z.string().trim().email().max(255),
  description: z.string().max(1000).nullish(),
  memberAccountIds: z.array(z.string().min(1)).min(1).max(100),
  allowSendAs: z.boolean().optional(),
  isActive: z.boolean().optional(),
} as const;

export const createMailGroupSchema = z.object(groupBaseFields).refine(
  (v) => new Set(v.memberAccountIds).size === v.memberAccountIds.length,
  { path: ['memberAccountIds'], message: 'Members must be distinct' },
);
export const updateMailGroupSchema = z.object(groupBaseFields).partial();

export const listMailGroupsQuery = z.object({
  /** Only the groups this mailbox is a member of. */
  accountId: z.string().optional(),
});

export type CreateMailGroupInput = z.infer<typeof createMailGroupSchema>;
export type UpdateMailGroupInput = z.infer<typeof updateMailGroupSchema>;
export type ListMailGroupsQuery = z.infer<typeof listMailGroupsQuery>;
