/**
 * Hoe systeemmails datums en tijden in het Nederlands schrijven. Zie
 * `../en/server-email-format.ts`.
 */
export const serverStrings = {
  date: {
    long: '{weekday} {d} {month} {y}',
    weekday: {
      '0': 'maandag',
      '1': 'dinsdag',
      '2': 'woensdag',
      '3': 'donderdag',
      '4': 'vrijdag',
      '5': 'zaterdag',
      '6': 'zondag',
    },
  },
  time: {
    pattern: '{h}:{mm}',
    zoned: '{hh}:{mm} {zone}',
    am: '',
    pm: '',
  },
  when: {
    pattern: '{date} om {time}',
  },
  zone: {
    column: 'nl-NL',
    prefix: 'GMT',
    plus: '+',
    minus: '-',
    separator: ':',
    zero: 'GMT',
  },
};
