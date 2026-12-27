/**
 * WeldMeet workspace settings (`/api/meeting-settings`): the words a guest's
 * name may not contain when they join a meeting from its link. Zod 4.
 */

import { z } from 'zod';

export const MAX_BLOCKED_NAME_WORDS = 500;
export const MAX_BLOCKED_NAME_WORD_LENGTH = 100;

export const meetingSettingsSchema = z.object({
  /** Whole words (or a few words in a row); capitals and accents make no difference. */
  blockedNameWords: z.array(z.string()),
});
export type MeetingSettings = z.infer<typeof meetingSettingsSchema>;

/** `PUT /api/meeting-settings`: the whole list. */
export const updateMeetingSettingsSchema = z.object({
  blockedNameWords: z
    .array(
      z
        .string()
        .trim()
        .min(1)
        .max(MAX_BLOCKED_NAME_WORD_LENGTH)
        .regex(/[\p{L}\p{N}]/u, 'Use at least one letter or number'),
    )
    .max(MAX_BLOCKED_NAME_WORDS),
});
export type UpdateMeetingSettingsInput = z.infer<typeof updateMeetingSettingsSchema>;
