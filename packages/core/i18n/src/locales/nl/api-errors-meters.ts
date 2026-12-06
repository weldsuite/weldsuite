// The meter engine's API error messages (ADR BILL-017: rust/crates/core-domain/src/meters.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "This workspace has used this month's allowance of its plan. Upgrade the plan to continue.":
    'Deze werkruimte heeft het maandelijkse tegoed van haar abonnement opgebruikt. Upgrade het abonnement om verder te gaan.',
  "This workspace has used this month's allowance of its plan and has no credits left to pay for more. Top up to continue.":
    'Deze werkruimte heeft het maandelijkse tegoed van haar abonnement opgebruikt en heeft geen credits meer om meer te betalen. Vul aan om verder te gaan.',
};
