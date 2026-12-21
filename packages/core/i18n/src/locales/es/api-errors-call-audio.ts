// The API error messages of WeldCall's recorded greetings and the routes of carrier numbers
// (rust/modules/call), merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "The audio is not a valid recording. Use a WAV file with one channel at 16 kHz.": "El audio no es una grabación válida. Usa un archivo WAV con un solo canal a 16 kHz.",
  "The recording is too long. A greeting or voicemail prompt may last 60 seconds, a menu prompt 90.": "La grabación es demasiado larga. Un saludo o el mensaje del buzón de voz puede durar 60 segundos y el mensaje del menú, 90.",
  "numberId is required": "numberId es obligatorio",
  "slot must be greeting, menu or voicemail": "slot debe ser greeting, menu o voicemail",
  "Recorded audio is only used by carrier numbers": "El audio grabado solo lo usan los números de operador",
  "The recorded audio does not belong to this number": "El audio grabado no pertenece a este número",
  "Failed to store the recording": "No se pudo guardar la grabación",
  "AI voice agents are not available on this number yet": "Los agentes de voz con IA aún no están disponibles en este número",
  "A menu on this number needs a recorded prompt": "Un menú en este número necesita un mensaje grabado",
};
