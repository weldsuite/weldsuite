// WeldChat's clip transcripts (rust/modules/chat/src/groups/clips.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "This clip already has a transcript": "Deze clip heeft al een transcript",
  "This clip is already being transcribed": "Er wordt al een transcript van deze clip gemaakt",
  "This clip's file is not stored in this workspace": "Het bestand van deze clip staat niet in deze werkruimte",
  'Only a channel admin can add members': 'Alleen een kanaalbeheerder kan leden toevoegen',
  'Thread parent message not found in this channel': 'Het bovenliggende bericht van de thread is niet gevonden in dit kanaal',
  'You cannot join this channel': 'Je kunt niet deelnemen aan dit kanaal',
  'messageId is required': 'messageId is verplicht',
  'type must be public or private': 'type moet public of private zijn',
  'A message can have at most {0} attachments': 'Een bericht kan maximaal {0} bijlagen hebben',
  'Slow mode is enabled — wait {0}s between messages': 'De langzame modus staat aan: wacht {0} s tussen berichten',
  'This channel is archived': 'Dit kanaal is gearchiveerd',
  'Threads are disabled in this channel': 'Threads zijn uitgeschakeld in dit kanaal',
  'Bookmarks and drafts are personal: use a personal key': 'Bladwijzers en concepten zijn persoonlijk: gebruik een persoonlijke sleutel',
  'This key can only use public channels': 'Deze sleutel kan alleen openbare kanalen gebruiken',
};
