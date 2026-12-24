/**
 * WeldDrive text the server writes: the notification a teammate gets when a
 * file or folder is shared with them, and the ones members get as their
 * storage fills up. Exported by `pnpm rust:i18n`.
 */
export const serverStrings = {
  share: {
    file: '{sharer} shared "{name}" with you',
    folder: '{sharer} shared the folder "{name}" with you',
    someone: 'Someone',
  },
  storage: {
    filling: {
      title: 'Your storage is filling up',
      body: '{used} of {limit} used. Delete mail or files you no longer need to make space.',
    },
    almostFull: {
      title: 'Your storage is almost full',
      body: '{used} of {limit} used. Once it is full, you can\'t upload new files.',
    },
    mailDeferred: {
      title: 'New mail is on hold',
      body: 'Your storage is full, so new mail is turned away for now. Make space and it arrives again.',
    },
  },
};
