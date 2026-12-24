/**
 * WeldDrive text the server writes: the notification a teammate gets when a
 * file or folder is shared with them, and the ones members get as their
 * storage fills up. Exported by `pnpm rust:i18n`.
 */
export const serverStrings = {
  share: {
    file: '{sharer} a partagé "{name}" avec vous',
    folder: '{sharer} a partagé le dossier "{name}" avec vous',
    someone: 'Quelqu’un',
  },
  storage: {
    filling: {
      title: 'Votre stockage se remplit',
      body: '{used} sur {limit} utilisés. Supprimez les e-mails ou les fichiers dont vous n’avez plus besoin pour libérer de la place.',
    },
    almostFull: {
      title: 'Votre stockage est presque plein',
      body: '{used} sur {limit} utilisés. Une fois plein, vous ne pourrez plus importer de fichiers.',
    },
    mailDeferred: {
      title: 'Les nouveaux e-mails sont en attente',
      body: 'Votre stockage est plein : les nouveaux e-mails sont refusés pour le moment. Libérez de la place et ils arriveront de nouveau.',
    },
  },
};
