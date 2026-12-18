// The API error messages of WeldCall's call recordings and their transcripts
// (rust/modules/call), merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "Failed to read recording": "No se pudo leer la grabación",
  "This call has no recording to transcribe": "Esta llamada no tiene ninguna grabación que transcribir",
  "This call is already being transcribed": "Esta llamada ya se está transcribiendo",
};
