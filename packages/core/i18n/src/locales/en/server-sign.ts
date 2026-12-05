/** WeldSign text the server writes. Exported by `pnpm rust:i18n`. */
export const serverStrings = {
  /** The date a signer signed on: `24 Oct 2026`. Tokens as in `server-format.ts`, `{mon}` being `month` below. */
  signedDate: '{d} {mon} {y}',
  /** Short month names as the signed date writes them (`Sept`, as `Intl` does for en-GB). */
  month: {
    '1': 'Jan',
    '2': 'Feb',
    '3': 'Mar',
    '4': 'Apr',
    '5': 'May',
    '6': 'Jun',
    '7': 'Jul',
    '8': 'Aug',
    '9': 'Sept',
    '10': 'Oct',
    '11': 'Nov',
    '12': 'Dec',
  },
};
