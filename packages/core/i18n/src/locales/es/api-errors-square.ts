// The API error messages of the Square connector's /v1/square routes (ADR INT-015:
// rust/modules/external-api), merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "Square cannot be reached from this server": "No se puede acceder a Square desde este servidor",
  "Square could not be reached. Try again later": "No se pudo acceder a Square. Inténtalo de nuevo más tarde",
  "Square did not accept the workspace's access token. Connect Square again under Settings → Integrations → Square": "Square no aceptó el token de acceso del espacio de trabajo. Vuelve a conectar Square en Configuración → Integraciones → Square",
  "Square is limiting requests. Try again in a minute": "Square está limitando las solicitudes. Inténtalo de nuevo en un minuto",
  "Square is not connected. A workspace admin can connect it under Settings → Integrations → Square": "Square no está conectado. Un administrador del espacio de trabajo puede conectarlo en Configuración → Integraciones → Square",
  "Square refused the request": "Square rechazó la solicitud",
  "The Square access token does not allow this request": "El token de acceso de Square no permite esta solicitud",
};
