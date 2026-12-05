/**
 * Hoe de Rust-backend getallen en datums in het Nederlands schrijft: de data
 * achter `weldsuite_i18n::format`. Zie `../en/server-format.ts`.
 */
export const serverStrings = {
  number: {
    group: '.',
    decimal: ',',
    minGroup: '1',
    percent: '{n}%',
  },
  currency: {
    space: ' ',
    position: 'before',
  },
  date: {
    short: '{dd}-{mm}-{y}',
    medium: '{d} {mon} {y}',
    long: '{d} {month} {y}',
  },
  month: {
    short: {
      '1': 'jan',
      '2': 'feb',
      '3': 'mrt',
      '4': 'apr',
      '5': 'mei',
      '6': 'jun',
      '7': 'jul',
      '8': 'aug',
      '9': 'sep',
      '10': 'okt',
      '11': 'nov',
      '12': 'dec',
    },
    long: {
      '1': 'januari',
      '2': 'februari',
      '3': 'maart',
      '4': 'april',
      '5': 'mei',
      '6': 'juni',
      '7': 'juli',
      '8': 'augustus',
      '9': 'september',
      '10': 'oktober',
      '11': 'november',
      '12': 'december',
    },
  },
  weekday: {
    short: { '0': 'ma', '1': 'di', '2': 'wo', '3': 'do', '4': 'vr', '5': 'za', '6': 'zo' },
    long: {
      '0': 'maandag',
      '1': 'dinsdag',
      '2': 'woensdag',
      '3': 'donderdag',
      '4': 'vrijdag',
      '5': 'zaterdag',
      '6': 'zondag',
    },
  },
};
