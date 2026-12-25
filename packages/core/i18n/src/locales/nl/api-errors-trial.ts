// The new-workspace trial's API error messages (ADR BILL-020: rust/modules/core-billing/src/trial.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "This workspace can't start a trial. Choose a plan to subscribe to instead.":
    'Deze werkruimte kan geen proefperiode starten. Kies in plaats daarvan een abonnement.',
  "This workspace can't start on the Free plan. Choose another plan instead.":
    "Deze werkruimte kan niet op het Free-abonnement beginnen. Kies een ander abonnement.",
  "You already have a workspace on the Free plan. Choose another plan for this one.":
    "Je hebt al een werkruimte op het Free-abonnement. Kies een ander abonnement voor deze werkruimte.",
  "Give the country as its two-letter ISO code, such as NL.":
    'Geef het land op als tweeletterige ISO-code, zoals NL.',
  "Plans for private use are not available yet.":
    'Abonnementen voor privégebruik zijn nog niet beschikbaar.',
};
