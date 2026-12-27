/** WeldReach text the server writes. Exported by `pnpm rust:i18n`. */
export const serverStrings = {
  /**
   * The hosted unsubscribe page of a campaign email (`/public/reach/unsubscribe`),
   * in the language of the reader's browser. `{workspace}` is the company in the
   * email's footer, `{email}` the recipient's masked address. The texts are the
   * WeldBound unsubscribe page's (`bound-portal.ts`).
   */
  unsubscribe: {
    title: 'Darse de baja',
    intro: 'Recibes correos de {workspace} en {email}.',
    doneTitle: 'Te has dado de baja',
    doneBody:
      '{workspace} ya no enviará correos de marketing a {email}. Es posible que aún llegue un correo que ya estaba en camino.',
    invalidTitle: 'Este enlace ya no funciona',
    invalidBody: 'Abre el enlace de un correo más reciente del remitente.',
    errorTitle: 'Algo ha salido mal',
    failed: 'No hemos podido darte de baja. Inténtalo de nuevo.',
  },
};
