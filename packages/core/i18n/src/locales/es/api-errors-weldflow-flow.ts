/**
 * The API's error messages in Spanish, by the English message the server writes:
 * WeldFlow's flow report (`rust/modules/flow/src/project_flow_report.rs`).
 * Exported by `pnpm rust:i18n`.
 */
export const apiErrors: Record<string, string> = {
  "Failed to load the flow report": "No se ha podido cargar el informe de flujo",
  "from and to must be days written as YYYY-MM-DD": "from y to deben ser días con el formato YYYY-MM-DD",
  "The end of the period must not be before its start": "El final del periodo no puede ser anterior a su inicio",
  "The period may cover at most 366 days": "El periodo puede abarcar 366 días como máximo",
};
