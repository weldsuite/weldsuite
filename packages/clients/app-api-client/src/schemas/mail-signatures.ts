/**
 * `/api/mail-signatures` — backed by `mail_signatures`.
 *
 * `personal` signatures belong to the member who made them; `company` ones are
 * shared with the whole workspace and `department` ones with the members in
 * `userIds`; both need mail-admin rights. Empty `accountIds` means every mail
 * account. `position` is where the signature sits in a reply or forward:
 * `above` the quoted original (right under what was written) or `below` it.
 */

import { z } from 'zod';

export const mailSignatureType = z.enum(['personal', 'company', 'department']);
export const mailSignaturePosition = z.enum(['above', 'below']);

const signatureBaseFields = {
  name: z.string().trim().min(1).max(255),
  content: z.string().min(1).max(100_000),
  isDefault: z.boolean().optional(),
  type: mailSignatureType.optional(),
  accountIds: z.array(z.string()).optional(),
  userIds: z.array(z.string()).optional(),
  includeInReplies: z.boolean().optional(),
  includeInForwards: z.boolean().optional(),
  position: mailSignaturePosition.optional(),
  tags: z.array(z.string()).optional(),
} as const;

export const createMailSignatureSchema = z.object(signatureBaseFields);
export const updateMailSignatureSchema = z.object(signatureBaseFields).partial();

export const listMailSignaturesQuery = z.object({
  type: mailSignatureType.optional(),
  /**
   * Only the signatures the caller may use (their own, the company's, and the
   * ones shared with them by name). Without it a mail admin also gets the shared
   * ones that name other people, to manage them.
   */
  usable: z.boolean().optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number<number>().int().min(1).max(100).optional(),
});

export type CreateMailSignatureInput = z.infer<typeof createMailSignatureSchema>;
export type UpdateMailSignatureInput = z.infer<typeof updateMailSignatureSchema>;
export type ListMailSignaturesQuery = z.infer<typeof listMailSignaturesQuery>;
