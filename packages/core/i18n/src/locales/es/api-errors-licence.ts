// The install licence's API error messages (ADR OPS-028: rust/bins/weldsuite/src/licence_api.rs and the
// seat checks in rust/modules/core-team), merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "Give a reason of at least 3 characters": "Indica un motivo de al menos 3 caracteres",
  "Paste the licence: it starts with wsl1.": "Pega la licencia: empieza por wsl1.",
  "The request body is too large": "El cuerpo de la solicitud es demasiado grande",
  "This WeldSuite install's licence has no seats left ({0} of {1} in use). Ask the install's administrator for more seats.":
    "La licencia de esta instalación de WeldSuite no tiene puestos libres ({0} de {1} en uso). Pide más puestos al administrador de la instalación.",
  "This WeldSuite install's licence has no seats left ({0} of {1} in use), so the invitation can't be accepted yet. Ask the install's administrator for more seats.":
    "La licencia de esta instalación de WeldSuite no tiene puestos libres ({0} de {1} en uso), así que la invitación aún no se puede aceptar. Pide más puestos al administrador de la instalación.",
};
