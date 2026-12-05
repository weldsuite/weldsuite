/**
 * How system emails write dates and times in a language, for the Rust
 * backend (`rust/crates/emails`). Numbers, month and weekday names come from
 * `server-format.ts`. Not part of the `en` bundle the apps load:
 * `pnpm rust:i18n` exports it as `email-format.<path>`.
 *
 * `date.long` takes `{weekday}`, `{month}`, `{d}` and `{y}`; `time.pattern`
 * takes `{h12}`, `{h}`, `{hh}`, `{mm}` and `{period}`; `when.pattern` takes
 * `{date}` and `{time}`.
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
    /** The date and the time together: `Wednesday, July 1, 2026 at 11:00 PM`. */
    pattern: '{date} at {time}',
  },
  zone: {
    /**
     * Which column of the zone-name table the language reads: `0` en-US,
     * `1` nl-NL (and es-ES, whose names are the same), `none` no names, only
     * the offset form.
     */
    column: '0',
    /** The offset form without a name: `GMT+2`, `GMT-3`, `GMT+5:30`, and `GMT` at offset zero. */
    prefix: 'GMT',
    minus: '-',
    zero: 'GMT',
  },
};
