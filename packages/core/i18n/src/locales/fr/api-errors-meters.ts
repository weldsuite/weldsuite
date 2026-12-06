// The meter engine's API error messages (ADR BILL-017: rust/crates/core-domain/src/meters.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "This workspace has used this month's allowance of its plan. Upgrade the plan to continue.":
    "Cet espace de travail a épuisé l'allocation mensuelle de son forfait. Passez à un forfait supérieur pour continuer.",
  "This workspace has used this month's allowance of its plan and has no credits left to pay for more. Top up to continue.":
    "Cet espace de travail a épuisé l'allocation mensuelle de son forfait et n'a plus de crédits pour payer davantage. Rechargez pour continuer.",
};
