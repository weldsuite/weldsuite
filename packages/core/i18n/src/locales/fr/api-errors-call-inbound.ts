// The API error messages of answering an inbound call on a carrier number
// (rust/modules/call, inbound_answer), merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "The call was already answered": "L'appel a déjà reçu une réponse",
  "This call is not ringing for you": "Cet appel ne sonne pas pour vous",
  "Phone calls are not available": "Les appels téléphoniques ne sont pas disponibles",
  "Could not join the call": "Impossible de rejoindre l'appel",
  "Handling the call worker event failed": "Échec du traitement de l'événement du worker d'appels",
  "Resuming the call worker rooms failed": "Échec de la reprise des salles du worker d'appels",
};
