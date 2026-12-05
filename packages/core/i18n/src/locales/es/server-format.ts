/**
 * How the Rust backend writes numbers and dates in Spanish: the data behind
 * `weldsuite_i18n::format`. See `../en/server-format.ts`. As `Intl` writes
 * es-ES: `1234,50 €`, `12.345`, `41,2 %`.
 */
export const serverStrings = {
  number: {
    group: '.',
    decimal: ',',
    minGroup: '2',
    percent: '{n}\u00a0%',
  },
  currency: {
    space: '\u00a0',
    position: 'after',
  },
  date: {
    short: '{dd}/{mm}/{y}',
    medium: '{d} {mon} {y}',
    long: '{d} de {month} de {y}',
  },
  month: {
    short: {
      '1': 'ene',
      '2': 'feb',
      '3': 'mar',
      '4': 'abr',
      '5': 'may',
      '6': 'jun',
      '7': 'jul',
      '8': 'ago',
      '9': 'sept',
      '10': 'oct',
      '11': 'nov',
      '12': 'dic',
    },
    long: {
      '1': 'enero',
      '2': 'febrero',
      '3': 'marzo',
      '4': 'abril',
      '5': 'mayo',
      '6': 'junio',
      '7': 'julio',
      '8': 'agosto',
      '9': 'septiembre',
      '10': 'octubre',
      '11': 'noviembre',
      '12': 'diciembre',
    },
  },
  weekday: {
    short: {
      '0': 'lun',
      '1': 'mar',
      '2': 'mié',
      '3': 'jue',
      '4': 'vie',
      '5': 'sáb',
      '6': 'dom',
    },
    long: {
      '0': 'lunes',
      '1': 'martes',
      '2': 'miércoles',
      '3': 'jueves',
      '4': 'viernes',
      '5': 'sábado',
      '6': 'domingo',
    },
  },
};
