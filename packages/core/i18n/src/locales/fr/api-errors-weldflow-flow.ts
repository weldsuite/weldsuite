/**
 * The API's error messages in French, by the English message the server writes:
 * WeldFlow's flow report (`rust/modules/flow/src/project_flow_report.rs`).
 * Exported by `pnpm rust:i18n`.
 */
export const apiErrors: Record<string, string> = {
  "Failed to load the flow report": "Échec du chargement du rapport de flux",
  "from and to must be days written as YYYY-MM-DD": "from et to doivent être des jours au format YYYY-MM-DD",
  "The end of the period must not be before its start": "La fin de la période ne peut pas précéder son début",
  "The period may cover at most 366 days": "La période peut couvrir 366 jours au maximum",
};
