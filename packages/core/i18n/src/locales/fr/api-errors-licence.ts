// The install licence's API error messages (ADR OPS-028: rust/bins/weldsuite/src/licence_api.rs and the
// seat checks in rust/modules/core-team), merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "Give a reason of at least 3 characters": "Indiquez un motif d’au moins 3 caractères",
  "Paste the licence: it starts with wsl1.": "Collez la licence : elle commence par wsl1.",
  "The request body is too large": "Le corps de la requête est trop volumineux",
  "This WeldSuite install's licence has no seats left ({0} of {1} in use). Ask the install's administrator for more seats.":
    "La licence de cette installation WeldSuite n’a plus de sièges libres ({0} sur {1} utilisés). Demandez davantage de sièges à l’administrateur de l’installation.",
  "This WeldSuite install's licence has no seats left ({0} of {1} in use), so the invitation can't be accepted yet. Ask the install's administrator for more seats.":
    "La licence de cette installation WeldSuite n’a plus de sièges libres ({0} sur {1} utilisés) : l’invitation ne peut donc pas encore être acceptée. Demandez davantage de sièges à l’administrateur de l’installation.",
};
