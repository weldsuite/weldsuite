/**
 * How system emails write dates and times in French. See
 * `../en/server-email-format.ts`. As `Intl` writes fr-FR: `lundi 12 octobre
 * 2026 à 15:00 UTC+2`, never a zone name (`UTC−3`, `UTC+0`).
 */
export const serverStrings = {
  date: {
    long: '{weekday} {d} {month} {y}',
    weekday: {
      '0': 'lundi',
      '1': 'mardi',
      '2': 'mercredi',
      '3': 'jeudi',
      '4': 'vendredi',
      '5': 'samedi',
      '6': 'dimanche',
    },
  },
  time: {
    pattern: '{h}:{mm}',
    zoned: '{hh}:{mm} {zone}',
    am: '',
    pm: '',
  },
  when: {
    pattern: '{date} à {time}',
  },
  zone: {
    column: 'fr-FR',
    prefix: 'UTC',
    plus: '+',
    minus: '\u2212',
    separator: ':',
    zero: 'UTC+0',
  },
};
