// The API error messages of WeldCall's recorded greetings and the routes of carrier numbers
// (rust/modules/call), merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "The audio is not a valid recording. Use a WAV file with one channel at 16 kHz.": "L'audio n'est pas un enregistrement valide. Utilisez un fichier WAV mono à 16 kHz.",
  "The recording is too long. A greeting or voicemail prompt may last 60 seconds, a menu prompt 90.": "L'enregistrement est trop long. Un message d'accueil ou d'invitation à la messagerie peut durer 60 secondes, un message de menu 90.",
  "numberId is required": "numberId est obligatoire",
  "slot must be greeting, menu or voicemail": "slot doit être greeting, menu ou voicemail",
  "Recorded audio is only used by carrier numbers": "L'audio enregistré n'est utilisé que par les numéros d'opérateur",
  "The recorded audio does not belong to this number": "L'audio enregistré n'appartient pas à ce numéro",
  "Failed to store the recording": "Échec de l'enregistrement du fichier",
  "AI voice agents are not available on this number yet": "Les agents vocaux IA ne sont pas encore disponibles sur ce numéro",
  "A menu on this number needs a recorded prompt": "Un menu sur ce numéro nécessite un message enregistré",
};
