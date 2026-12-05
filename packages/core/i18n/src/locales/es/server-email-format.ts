/**
 * How system emails write dates and times in Spanish. See
 * `../en/server-email-format.ts`. As `Intl` writes es-ES: `lunes, 12 de
 * octubre de 2026, 15:00 CEST`; its zone names are the Dutch column's.
 */
export const serverStrings = {
  date: {
    long: '{weekday}, {d} de {month} de {y}',
  },
  time: {
    pattern: '{h}:{mm}',
    am: 'a. m.',
    pm: 'p. m.',
  },
  when: {
    pattern: '{date}, {time}',
  },
  zone: {
    column: '1',
    prefix: 'GMT',
    minus: '-',
    zero: 'GMT',
  },
};
