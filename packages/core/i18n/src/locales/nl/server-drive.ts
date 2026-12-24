/**
 * WeldDrive text the server writes: the notification a teammate gets when a
 * file or folder is shared with them, and the ones members get as their
 * storage fills up. Exported by `pnpm rust:i18n`.
 */
export const serverStrings = {
  share: {
    file: '{sharer} heeft "{name}" met je gedeeld',
    folder: '{sharer} heeft de map "{name}" met je gedeeld',
    someone: 'Iemand',
  },
  storage: {
    filling: {
      title: 'Je opslag raakt vol',
      body: '{used} van {limit} gebruikt. Verwijder mail of bestanden die je niet meer nodig hebt om ruimte te maken.',
    },
    almostFull: {
      title: 'Je opslag is bijna vol',
      body: '{used} van {limit} gebruikt. Is de opslag vol, dan kun je geen nieuwe bestanden uploaden.',
    },
    mailDeferred: {
      title: 'Nieuwe mail wacht',
      body: 'Je opslag is vol, dus nieuwe mail wordt voorlopig geweigerd. Maak ruimte en mail komt weer binnen.',
    },
  },
};
