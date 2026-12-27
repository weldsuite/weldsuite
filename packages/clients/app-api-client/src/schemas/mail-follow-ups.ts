/**
 * `/api/mail-follow-ups`: "remind me if nobody replies" on a sent mail.
 */

import { z } from 'zod';

export const createMailFollowUpSchema = z.object({
  /** The sent (or scheduled) mail. */
  messageId: z.string().min(1).max(30),
  remindAt: z.string().datetime(),
});

export type CreateMailFollowUpInput = z.infer<typeof createMailFollowUpSchema>;
