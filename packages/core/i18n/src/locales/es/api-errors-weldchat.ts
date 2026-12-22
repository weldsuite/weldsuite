// WeldChat's clip transcripts (rust/modules/chat/src/groups/clips.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "This clip already has a transcript": "Este clip ya tiene una transcripción",
  "This clip is already being transcribed": "Este clip ya se está transcribiendo",
  "This clip's file is not stored in this workspace": "El archivo de este clip no está guardado en este espacio de trabajo",
  'Only a channel admin can add members': 'Solo un administrador del canal puede añadir miembros',
  'Thread parent message not found in this channel': 'No se encontró el mensaje principal del hilo en este canal',
  'You cannot join this channel': 'No puedes unirte a este canal',
  'messageId is required': 'messageId es obligatorio',
  'type must be public or private': 'type debe ser public o private',
  'A message can have at most {0} attachments': 'Un mensaje puede tener como máximo {0} archivos adjuntos',
  'Slow mode is enabled — wait {0}s between messages': 'El modo lento está activado: espera {0} s entre mensajes',
  'This channel is archived': 'Este canal está archivado',
  'Threads are disabled in this channel': 'Los hilos están desactivados en este canal',
  'Bookmarks and drafts are personal: use a personal key': 'Los marcadores y borradores son personales: usa una clave personal',
  'This key can only use public channels': 'Esta clave solo puede usar canales públicos',
};
