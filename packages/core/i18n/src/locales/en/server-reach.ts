/** WeldReach text the server writes. Exported by `pnpm rust:i18n`. */
export const serverStrings = {
  /**
   * The hosted unsubscribe page of a campaign email (`/public/reach/unsubscribe`),
   * in the language of the reader's browser. `{workspace}` is the company in the
   * email's footer, `{email}` the recipient's masked address. The texts are the
   * WeldBound unsubscribe page's (`bound-portal.ts`).
   */
  unsubscribe: {
    title: 'Unsubscribe',
    intro: 'You receive emails from {workspace} at {email}.',
    doneTitle: 'You are unsubscribed',
    doneBody:
      '{workspace} will no longer send marketing emails to {email}. An email that was already on its way may still arrive.',
    invalidTitle: 'This link no longer works',
    invalidBody: 'Open the link in a more recent email from the sender.',
    errorTitle: 'Something went wrong',
    failed: 'We could not unsubscribe you. Try again.',
  },
};
