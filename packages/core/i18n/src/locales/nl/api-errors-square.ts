// The API error messages of the Square connector's /v1/square routes (ADR INT-015:
// rust/modules/external-api), merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "Square cannot be reached from this server": "Square is vanaf deze server niet bereikbaar",
  "Square could not be reached. Try again later": "Square was niet bereikbaar. Probeer het later opnieuw",
  "Square did not accept the workspace's access token. Connect Square again under Settings → Integrations → Square": "Square heeft het toegangstoken van de werkruimte niet geaccepteerd. Koppel Square opnieuw onder Instellingen → Integraties → Square",
  "Square is limiting requests. Try again in a minute": "Square beperkt het aantal verzoeken. Probeer het over een minuut opnieuw",
  "Square is not connected. A workspace admin can connect it under Settings → Integrations → Square": "Square is niet gekoppeld. Een beheerder van de werkruimte kan het koppelen onder Instellingen → Integraties → Square",
  "Square refused the request": "Square heeft het verzoek geweigerd",
  "The Square access token does not allow this request": "Het Square-toegangstoken staat dit verzoek niet toe",
};
