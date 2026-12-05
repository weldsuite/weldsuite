/**
 * How the Rust backend writes numbers and dates in a language: the data
 * behind `weldsuite_i18n::format`. Not part of the `en` bundle the apps load
 * (not registered in `./index.ts`): `pnpm rust:i18n` exports it to
 * `rust/catalogs/i18n/strings.en.json`, as `format.<path>`.
 *
 * Date patterns take `{d}` day, `{dd}` day with two digits, `{m}` month
 * number, `{mm}` with two digits, `{mon}` short and `{month}` long month name
 * and `{y}` year. Weekdays count from Monday (0).
 */
export const serverStrings = {
  number: {
    group: ',',
    decimal: '.',
    /**
     * How many digits the first group needs before a number is grouped at all
     * (CLDR's minimumGroupingDigits): `1` writes `1,000`, `2` writes `1000` and
     * `10,000`.
     */
    minGroup: '1',
    /** A percentage, `{n}` the number: `12.5%`. */
    percent: '{n}%',
  },
  currency: {
    /** Between the symbol and the amount: `€1,234.50`. */
    space: '',
    /** Where the symbol goes, `before` or `after` the amount: `€1,234.50`, `1234,50 €`. */
    position: 'before',
  },
  date: {
    short: '{d} {mon} {y}',
    medium: '{mon} {d}, {y}',
    long: '{month} {d}, {y}',
  },
  month: {
    short: {
      '1': 'Jan',
      '2': 'Feb',
      '3': 'Mar',
      '4': 'Apr',
      '5': 'May',
      '6': 'Jun',
      '7': 'Jul',
      '8': 'Aug',
      '9': 'Sep',
      '10': 'Oct',
      '11': 'Nov',
      '12': 'Dec',
    },
    long: {
      '1': 'January',
      '2': 'February',
      '3': 'March',
      '4': 'April',
      '5': 'May',
      '6': 'June',
      '7': 'July',
      '8': 'August',
      '9': 'September',
      '10': 'October',
      '11': 'November',
      '12': 'December',
    },
  },
  weekday: {
    short: { '0': 'Mon', '1': 'Tue', '2': 'Wed', '3': 'Thu', '4': 'Fri', '5': 'Sat', '6': 'Sun' },
    long: {
      '0': 'Monday',
      '1': 'Tuesday',
      '2': 'Wednesday',
      '3': 'Thursday',
      '4': 'Friday',
      '5': 'Saturday',
      '6': 'Sunday',
    },
  },
};
