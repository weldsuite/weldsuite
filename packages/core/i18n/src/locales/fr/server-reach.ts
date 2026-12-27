/** WeldReach text the server writes. Exported by `pnpm rust:i18n`. */
export const serverStrings = {
  /**
   * The hosted unsubscribe page of a campaign email (`/public/reach/unsubscribe`),
   * in the language of the reader's browser. `{workspace}` is the company in the
   * email's footer, `{email}` the recipient's masked address. The texts are the
   * WeldBound unsubscribe page's (`bound-portal.ts`).
   */
  unsubscribe: {
    title: 'Se désinscrire',
    intro: 'Vous recevez les e-mails de {workspace} à l’adresse {email}.',
    doneTitle: 'Vous êtes désinscrit',
    doneBody:
      '{workspace} n’enverra plus d’e-mails marketing à {email}. Un e-mail déjà en route peut encore arriver.',
    invalidTitle: 'Ce lien ne fonctionne plus',
    invalidBody: 'Ouvrez le lien d’un e-mail plus récent de l’expéditeur.',
    errorTitle: 'Une erreur s’est produite',
    failed: 'Nous n’avons pas pu vous désinscrire. Réessayez.',
  },
};
