/**
 * How system emails write dates and times in Spanish. See
 * `../en/server-email-format.ts`. As `Intl` writes es-ES: `lunes, 12 de
 * octubre de 2026, 15:00 CEST`; its zone names are the Dutch column's.
 */
export const serverStrings = {
  date: {
    long: '{weekday}, {d} de {month} de {y}',
    weekday: {
      '0': 'lunes',
      '1': 'martes',
      '2': 'miércoles',
      '3': 'jueves',
      '4': 'viernes',
      '5': 'sábado',
      '6': 'domingo',
    },
  },
  time: {
    pattern: '{h}:{mm}',
    zoned: '{h}:{mm} {zone}',
    am: '',
    pm: '',
  },
  when: {
    pattern: '{date}, {time}',
  },
  zone: {
    column: 'es-ES',
    prefix: 'GMT',
    plus: '+',
    minus: '-',
    separator: ':',
    zero: 'GMT',
  },
};
