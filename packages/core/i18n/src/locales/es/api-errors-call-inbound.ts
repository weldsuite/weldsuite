// The API error messages of answering an inbound call on a carrier number
// (rust/modules/call, inbound_answer), merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "The call was already answered": "La llamada ya fue atendida",
  "This call is not ringing for you": "Esta llamada no está sonando para ti",
  "Phone calls are not available": "Las llamadas telefónicas no están disponibles",
  "Could not join the call": "No se pudo unir a la llamada",
  "Handling the call worker event failed": "Error al procesar el evento del worker de llamadas",
  "Resuming the call worker rooms failed": "Error al reanudar las salas del worker de llamadas",
};
