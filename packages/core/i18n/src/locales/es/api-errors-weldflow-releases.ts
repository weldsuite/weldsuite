/**
 * The API's error messages in Spanish, by the English message the server writes:
 * WeldFlow's releases (`rust/modules/flow/src/project_releases.rs`).
 * Exported by `pnpm rust:i18n`.
 */
export const apiErrors: Record<string, string> = {
  "Failed to list releases": "No se pudieron cargar las versiones",
  "Failed to fetch the release": "No se pudo cargar la versión",
  "Failed to create the release": "No se pudo crear la versión",
  "Failed to update the release": "No se pudo actualizar la versión",
  "Failed to delete the release": "No se pudo eliminar la versión",
  "Failed to release": "No se pudo publicar la versión",
  "Failed to reopen the release": "No se pudo reabrir la versión",
  "This release is already out": "Esta versión ya está publicada",
  "This release isn't out yet": "Esta versión aún no está publicada",
  "This project already has a release with this name": "Este proyecto ya tiene una versión con este nombre",
  "Unfinished items can only move to another planned release of this project": "Los elementos sin terminar solo pueden pasar a otra versión planificada de este proyecto",
};
