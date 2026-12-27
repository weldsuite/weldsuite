/** When a snoozed signal can come back, in days from today. */
export const SNOOZE_DAYS = { snoozeTomorrow: 1, snoozeThreeDays: 3, snoozeWeek: 7 } as const;
export type SnoozeChoice = keyof typeof SNOOZE_DAYS;
export const SNOOZE_CHOICES = Object.keys(SNOOZE_DAYS) as SnoozeChoice[];

/** Nine in the morning, the reader's time, that many days from `now`. */
export function snoozeUntil(choice: SnoozeChoice, now: Date = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + SNOOZE_DAYS[choice], 9);
}
