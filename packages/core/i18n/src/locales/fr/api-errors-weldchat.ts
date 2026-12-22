// WeldChat's clip transcripts (rust/modules/chat/src/groups/clips.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "This clip already has a transcript": "Ce clip a déjà une transcription",
  "This clip is already being transcribed": "La transcription de ce clip est déjà en cours",
  "This clip's file is not stored in this workspace": "Le fichier de ce clip n'est pas stocké dans cet espace de travail",
  'Only a channel admin can add members': 'Seul un administrateur du canal peut ajouter des membres',
  'Thread parent message not found in this channel': 'Le message parent du fil est introuvable dans ce canal',
  'You cannot join this channel': 'Vous ne pouvez pas rejoindre ce canal',
  'messageId is required': 'messageId est obligatoire',
  'type must be public or private': 'type doit être public ou private',
  'A message can have at most {0} attachments': 'Un message peut contenir au maximum {0} pièces jointes',
  'Slow mode is enabled — wait {0}s between messages': 'Le mode lent est activé : attendez {0} s entre les messages',
  'This channel is archived': 'Ce canal est archivé',
  'Threads are disabled in this channel': 'Les fils de discussion sont désactivés dans ce canal',
  'Bookmarks and drafts are personal: use a personal key': 'Les favoris et les brouillons sont personnels : utilisez une clé personnelle',
  'This key can only use public channels': 'Cette clé ne peut utiliser que les canaux publics',
};
