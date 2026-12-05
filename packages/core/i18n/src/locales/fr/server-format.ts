/**
 * How the Rust backend writes numbers and dates in French: the data behind
 * `weldsuite_i18n::format`. See `../en/server-format.ts`. As `Intl` writes
 * fr-FR: `1 234,50 €`, `41,2 %` (narrow no-break space between groups).
 */
export const serverStrings = {
  number: {
    group: '\u202f',
    decimal: ',',
    minGroup: '1',
    percent: '{n}\u00a0%',
  },
  currency: {
    space: '\u00a0',
    position: 'after',
  },
  date: {
    short: '{dd}/{mm}/{y}',
    medium: '{d} {mon} {y}',
    long: '{d} {month} {y}',
  },
  month: {
    short: {
      '1': 'janv.',
      '2': 'févr.',
      '3': 'mars',
      '4': 'avr.',
      '5': 'mai',
      '6': 'juin',
      '7': 'juil.',
      '8': 'août',
      '9': 'sept.',
      '10': 'oct.',
      '11': 'nov.',
      '12': 'déc.',
    },
    long: {
      '1': 'janvier',
      '2': 'février',
      '3': 'mars',
      '4': 'avril',
      '5': 'mai',
      '6': 'juin',
      '7': 'juillet',
      '8': 'août',
      '9': 'septembre',
      '10': 'octobre',
      '11': 'novembre',
      '12': 'décembre',
    },
  },
  weekday: {
    short: {
      '0': 'lun.',
      '1': 'mar.',
      '2': 'mer.',
      '3': 'jeu.',
      '4': 'ven.',
      '5': 'sam.',
      '6': 'dim.',
    },
    long: {
      '0': 'lundi',
      '1': 'mardi',
      '2': 'mercredi',
      '3': 'jeudi',
      '4': 'vendredi',
      '5': 'samedi',
      '6': 'dimanche',
    },
  },
};
