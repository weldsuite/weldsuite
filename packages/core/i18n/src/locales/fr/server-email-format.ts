/**
 * How system emails write dates and times in French. See
 * `../en/server-email-format.ts`. As `Intl` writes fr-FR: `lundi 12 octobre
 * 2026 à 15:00 UTC+2`, never a zone name (`UTC−3`, `UTC+0`).
 */
export const serverStrings = {
  date: {
    long: '{weekday} {d} {month} {y}',
  },
  time: {
    pattern: '{hh}:{mm}',
    am: 'AM',
    pm: 'PM',
  },
  when: {
    pattern: '{date} à {time}',
  },
  zone: {
    column: 'none',
    prefix: 'UTC',
    minus: '\u2212',
    zero: 'UTC+0',
  },
};
