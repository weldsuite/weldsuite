// The meter engine's API error messages (ADR BILL-017: rust/crates/core-domain/src/meters.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "This workspace has used this month's allowance of its plan. Upgrade the plan to continue.":
    'Este espacio de trabajo ha agotado la asignación mensual de su plan. Mejora el plan para continuar.',
  "This workspace has used this month's allowance of its plan and has no credits left to pay for more. Top up to continue.":
    'Este espacio de trabajo ha agotado la asignación mensual de su plan y no le quedan créditos para pagar más. Recarga para continuar.',
};
