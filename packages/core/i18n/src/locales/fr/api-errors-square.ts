// The API error messages of the Square connector's /v1/square routes (ADR INT-015:
// rust/modules/external-api), merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "Square cannot be reached from this server": "Square est injoignable depuis ce serveur",
  "Square could not be reached. Try again later": "Square n'a pas pu être joint. Réessayez plus tard",
  "Square did not accept the workspace's access token. Connect Square again under Settings → Integrations → Square": "Square n'a pas accepté le jeton d'accès de l'espace de travail. Reconnectez Square dans Paramètres → Intégrations → Square",
  "Square is limiting requests. Try again in a minute": "Square limite les requêtes. Réessayez dans une minute",
  "Square is not connected. A workspace admin can connect it under Settings → Integrations → Square": "Square n'est pas connecté. Un administrateur de l'espace de travail peut le connecter dans Paramètres → Intégrations → Square",
  "Square refused the request": "Square a refusé la requête",
  "The Square access token does not allow this request": "Le jeton d'accès Square n'autorise pas cette requête",
};
