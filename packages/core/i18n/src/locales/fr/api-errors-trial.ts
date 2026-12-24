// The new-workspace trial's API error messages (ADR BILL-020: rust/modules/core-billing/src/trial.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "This workspace can't start a trial. Choose a plan to subscribe to instead.":
    "Cet espace de travail ne peut pas démarrer d'essai. Choisissez plutôt une offre à laquelle vous abonner.",
  "This workspace can't start on the Free plan. Choose another plan instead.":
    "Cet espace de travail ne peut pas démarrer avec l'offre Free. Choisissez une autre offre.",
  "You already have a workspace on the Free plan. Choose another plan for this one.":
    "Vous avez déjà un espace de travail avec l'offre Free. Choisissez une autre offre pour celui-ci.",
  "Give the country as its two-letter ISO code, such as NL.":
    'Indiquez le pays par son code ISO à deux lettres, par exemple NL.',
  "Plans for private use are not available yet.":
    'Les offres pour un usage privé ne sont pas encore disponibles.',
};
