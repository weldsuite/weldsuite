/**
 * The API's error messages in Dutch, by the English message the server writes:
 * WeldFlow's flow report (`rust/modules/flow/src/project_flow_report.rs`).
 * Exported by `pnpm rust:i18n`.
 */
export const apiErrors: Record<string, string> = {
  "Failed to load the flow report": "Doorstroomrapport laden mislukt",
  "from and to must be days written as YYYY-MM-DD": "from en to moeten dagen zijn in de vorm YYYY-MM-DD",
  "The end of the period must not be before its start": "Het einde van de periode mag niet voor het begin liggen",
  "The period may cover at most 366 days": "De periode mag hoogstens 366 dagen beslaan",
};
