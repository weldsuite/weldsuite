/** WeldReach text the server writes. Exported by `pnpm rust:i18n`. */
export const serverStrings = {
  /**
   * The hosted unsubscribe page of a campaign email (`/public/reach/unsubscribe`),
   * in the language of the reader's browser. `{workspace}` is the company in the
   * email's footer, `{email}` the recipient's masked address. The texts are the
   * WeldBound unsubscribe page's (`bound-portal.ts`).
   */
  unsubscribe: {
    title: 'Afmelden',
    intro: 'Je ontvangt e-mails van {workspace} op {email}.',
    doneTitle: 'Je bent afgemeld',
    doneBody:
      '{workspace} stuurt geen marketingmails meer naar {email}. Een e-mail die al onderweg was, kan nog binnenkomen.',
    invalidTitle: 'Deze link werkt niet meer',
    invalidBody: 'Open de link in een recentere e-mail van de afzender.',
    errorTitle: 'Er ging iets mis',
    failed: 'We konden je niet afmelden. Probeer het opnieuw.',
  },
};
