// The install licence's API error messages (ADR OPS-028: rust/bins/weldsuite/src/licence_api.rs and the
// seat checks in rust/modules/core-team), merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "Give a reason of at least 3 characters": "Geef een reden van minstens 3 tekens",
  "Paste the licence: it starts with wsl1.": "Plak de licentie: die begint met wsl1.",
  "The request body is too large": "Het verzoek is te groot",
  "This WeldSuite install's licence has no seats left ({0} of {1} in use). Ask the install's administrator for more seats.":
    "De licentie van deze WeldSuite-installatie heeft geen plaatsen meer over ({0} van {1} in gebruik). Vraag de beheerder van de installatie om meer plaatsen.",
  "This WeldSuite install's licence has no seats left ({0} of {1} in use), so the invitation can't be accepted yet. Ask the install's administrator for more seats.":
    "De licentie van deze WeldSuite-installatie heeft geen plaatsen meer over ({0} van {1} in gebruik), dus de uitnodiging kan nog niet worden geaccepteerd. Vraag de beheerder van de installatie om meer plaatsen.",
};
