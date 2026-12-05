/**
 * How system emails write dates and times in a language, for the Rust
 * backend (`rust/crates/emails`). Numbers, month and weekday names come from
 * `server-format.ts`. Not part of the `en` bundle the apps load:
 * `pnpm rust:i18n` exports it as `email-format.<path>`.
 *
 * `date.long` takes `{weekday}`, `{month}`, `{d}` and `{y}`; `time.pattern`
 * takes `{h12}`, `{h}`, `{hh}`, `{mm}` and `{period}`.
 */
export const serverStrings = {
  date: {
    long: '{weekday}, {month} {d}, {y}',
  },
  time: {
    pattern: '{h12}:{mm} {period}',
    am: 'AM',
    pm: 'PM',
  },
  when: {
    /** Between the date and the time: `Wednesday, July 1, 2026 at 11:00 PM`. */
    joiner: 'at',
  },
  zone: {
    /** Which column of the zone-name table the language reads (0 = en-US, 1 = nl-NL). */
    column: '0',
  },
};
