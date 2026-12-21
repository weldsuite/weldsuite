// The API error messages of WeldCall's recorded greetings and the routes of carrier numbers
// (rust/modules/call), merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "The audio is not a valid recording. Use a WAV file with one channel at 16 kHz.": "De audio is geen geldige opname. Gebruik een WAV-bestand met één kanaal op 16 kHz.",
  "The recording is too long. A greeting or voicemail prompt may last 60 seconds, a menu prompt 90.": "De opname is te lang. Een begroeting of voicemailtekst mag 60 seconden duren, een menutekst 90.",
  "numberId is required": "numberId is verplicht",
  "slot must be greeting, menu or voicemail": "slot moet greeting, menu of voicemail zijn",
  "Recorded audio is only used by carrier numbers": "Opgenomen audio wordt alleen gebruikt door nummers van een carrier",
  "The recorded audio does not belong to this number": "De opgenomen audio hoort niet bij dit nummer",
  "Failed to store the recording": "Opname opslaan mislukt",
  "AI voice agents are not available on this number yet": "AI-spraakagenten zijn nog niet beschikbaar op dit nummer",
  "A menu on this number needs a recorded prompt": "Een menu op dit nummer heeft een opgenomen tekst nodig",
};
