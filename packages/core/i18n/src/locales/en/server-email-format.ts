/**
 * How system emails write dates and times in a language, for the Rust
 * backend (`rust/crates/emails`): what `Intl.DateTimeFormat` writes in the
 * TypeScript emails (`packages/core/emails/src/format.ts`). Numbers and month
 * names come from `server-format.ts`. Not part of the `en` bundle the apps
 * load: `pnpm rust:i18n` exports it as `email-format.<path>`, and checks it
 * against `Intl` (`scripts/email-intl-format.ts`). The languages kept as a
 * translation memory get theirs from `Intl` there.
 *
 * `date.long` takes `{weekday}`, `{month}`, `{d}`, `{dd}` and `{y}`;
 * `time.pattern` takes `{h12}`, `{h}`, `{hh}`, `{mm}` and `{period}`, and
 * `time.zoned` those and `{zone}`; `when.pattern` takes `{date}` and `{time}`.
 */
export const serverStrings = {
  date: {
    long: '{weekday}, {month} {d}, {y}',
    /** The weekdays as the long date writes them, Monday first (some languages inflect them there). */
    weekday: {
      '0': 'Monday',
      '1': 'Tuesday',
      '2': 'Wednesday',
      '3': 'Thursday',
      '4': 'Friday',
      '5': 'Saturday',
      '6': 'Sunday',
    },
  },
  time: {
    pattern: '{h12}:{mm} {period}',
    /** With the zone (`{zone}`): a language can pad the hour or put the zone first there. */
    zoned: '{h12}:{mm} {period} {zone}',
    am: 'AM',
    pm: 'PM',
  },
  when: {
    /** The date and the time together: `Wednesday, July 1, 2026 at 11:00 PM`. */
    pattern: '{date} at {time}',
  },
  zone: {
    /**
     * The language's column of the zone names (`rust/catalogs/i18n/zone-names.json`, by its Intl tag),
     * `none` when it writes every zone in the offset form.
     */
    column: 'en-US',
    /** The offset form without a name: `GMT+2`, `GMT-3`, `GMT+5:30`, and `GMT` at offset zero. */
    prefix: 'GMT',
    plus: '+',
    minus: '-',
    separator: ':',
    zero: 'GMT',
  },
};
