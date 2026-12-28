/**
 * The API's error messages in Dutch, by the English message the server writes:
 * WeldFlow's releases (`rust/modules/flow/src/project_releases.rs`).
 * Exported by `pnpm rust:i18n`.
 */
export const apiErrors: Record<string, string> = {
  "Failed to list releases": "Releases laden mislukt",
  "Failed to fetch the release": "De release laden mislukt",
  "Failed to create the release": "De release aanmaken mislukt",
  "Failed to update the release": "De release bijwerken mislukt",
  "Failed to delete the release": "De release verwijderen mislukt",
  "Failed to release": "Uitbrengen mislukt",
  "Failed to reopen the release": "De release heropenen mislukt",
  "This release is already out": "Deze release is al uitgebracht",
  "This release isn't out yet": "Deze release is nog niet uitgebracht",
  "This project already has a release with this name": "Dit project heeft al een release met deze naam",
  "Unfinished items can only move to another planned release of this project": "Onafgeronde items kunnen alleen naar een andere geplande release van dit project",
};
