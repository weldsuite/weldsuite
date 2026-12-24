// The new-workspace trial's API error messages (ADR BILL-020: rust/modules/core-billing/src/trial.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "This workspace can't start a trial. Choose a plan to subscribe to instead.":
    'Este espacio de trabajo no puede iniciar una prueba. Elige un plan al que suscribirte.',
  "This workspace can't start on the Free plan. Choose another plan instead.":
    "Este espacio de trabajo no puede empezar con el plan Free. Elige otro plan.",
  "You already have a workspace on the Free plan. Choose another plan for this one.":
    "Ya tienes un espacio de trabajo con el plan Free. Elige otro plan para este.",
  "Give the country as its two-letter ISO code, such as NL.":
    'Indica el país con su código ISO de dos letras, como NL.',
  "Plans for private use are not available yet.":
    'Los planes para uso privado aún no están disponibles.',
};
