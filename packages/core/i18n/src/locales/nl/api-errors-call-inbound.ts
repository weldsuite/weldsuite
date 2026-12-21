// The API error messages of answering an inbound call on a carrier number
// (rust/modules/call, inbound_answer), merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "The call was already answered": "De oproep is al beantwoord",
  "This call is not ringing for you": "Deze oproep gaat niet bij jou over",
  "Phone calls are not available": "Telefoongesprekken zijn niet beschikbaar",
  "Could not join the call": "Kon niet deelnemen aan het gesprek",
  "Handling the call worker event failed": "Het verwerken van de gebeurtenis van de gespreksworker is mislukt",
  "Resuming the call worker rooms failed": "Het hervatten van de kamers van de gespreksworker is mislukt",
};
