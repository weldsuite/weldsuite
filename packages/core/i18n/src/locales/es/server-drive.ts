/**
 * WeldDrive text the server writes: the notification a teammate gets when a
 * file or folder is shared with them, and the ones members get as their
 * storage fills up. Exported by `pnpm rust:i18n`.
 */
export const serverStrings = {
  share: {
    file: '{sharer} ha compartido "{name}" contigo',
    folder: '{sharer} ha compartido la carpeta "{name}" contigo',
    someone: 'Alguien',
  },
  storage: {
    filling: {
      title: 'Tu almacenamiento se está llenando',
      body: '{used} de {limit} en uso. Elimina el correo o los archivos que ya no necesites para liberar espacio.',
    },
    almostFull: {
      title: 'Tu almacenamiento está casi lleno',
      body: '{used} de {limit} en uso. Cuando esté lleno, no podrás subir archivos nuevos.',
    },
    mailDeferred: {
      title: 'El correo nuevo está en espera',
      body: 'Tu almacenamiento está lleno, así que el correo nuevo se rechaza por ahora. Libera espacio y volverá a llegar.',
    },
  },
};
