/**
 * When the automatic reminders of a request (or a template) go out. A request
 * holds three numbers: the days until the first one, the days between them,
 * and how many there are at most, the first included. The server counts from
 * the moment a signer is emailed (`rust/modules/sign/src/schedule.rs`).
 */

import type { SignEnvelopeDetail } from '@weldsuite/app-api-client/schemas/weldsign';

export type ReminderValues = Pick<SignEnvelopeDetail, 'reminderAfterDays' | 'reminderEveryDays' | 'reminderMaxCount'>;

/** The schedules to pick as they are; anything else is the sender's own. */
export const REMINDER_PRESETS = {
  standard: { reminderAfterDays: 3, reminderEveryDays: 3, reminderMaxCount: 3 },
  daily: { reminderAfterDays: 1, reminderEveryDays: 1, reminderMaxCount: 5 },
  weekly: { reminderAfterDays: 7, reminderEveryDays: 7, reminderMaxCount: 3 },
} as const satisfies Record<string, ReminderValues>;

export type ReminderPreset = keyof typeof REMINDER_PRESETS;
export type ReminderMode = ReminderPreset | 'custom' | 'off';

export const NO_REMINDERS: ReminderValues = { reminderAfterDays: null, reminderEveryDays: null, reminderMaxCount: null };

/** What the server uses for a request that has a first reminder but no maximum. */
const DEFAULT_MAX = 3;

/** The days after the email on which a reminder goes out; empty without reminders. */
export function reminderDays({ reminderAfterDays, reminderEveryDays, reminderMaxCount }: ReminderValues): number[] {
  if (!reminderAfterDays) return [];
  const every = reminderEveryDays ?? reminderAfterDays;
  return Array.from({ length: reminderMaxCount ?? DEFAULT_MAX }, (_, i) => reminderAfterDays + i * every);
}

/** The preset that sends on the same days, else `custom`, or `off`. */
export function reminderModeOf(values: ReminderValues): ReminderMode {
  const days = reminderDays(values).join();
  if (!days) return 'off';
  const presets = Object.keys(REMINDER_PRESETS) as ReminderPreset[];
  return presets.find((preset) => reminderDays(REMINDER_PRESETS[preset]).join() === days) ?? 'custom';
}
