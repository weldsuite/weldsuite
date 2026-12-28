/**
 * The API's error messages in French, by the English message the server writes:
 * WeldFlow's releases (`rust/modules/flow/src/project_releases.rs`).
 * Exported by `pnpm rust:i18n`.
 */
export const apiErrors: Record<string, string> = {
  "Failed to list releases": "Impossible de charger les versions",
  "Failed to fetch the release": "Impossible de charger la version",
  "Failed to create the release": "Impossible de créer la version",
  "Failed to update the release": "Impossible de modifier la version",
  "Failed to delete the release": "Impossible de supprimer la version",
  "Failed to release": "Impossible de publier la version",
  "Failed to reopen the release": "Impossible de rouvrir la version",
  "This release is already out": "Cette version est déjà publiée",
  "This release isn't out yet": "Cette version n'est pas encore publiée",
  "This project already has a release with this name": "Ce projet a déjà une version portant ce nom",
  "Unfinished items can only move to another planned release of this project": "Les éléments non terminés ne peuvent passer que dans une autre version planifiée de ce projet",
};
