// The owner's data export (Settings → Data export: rust/modules/core-team/src/exports),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "An export of this workspace is already in progress.":
    "Un export de cet espace de travail est déjà en cours.",
  "Downloads are not configured on this install.":
    "Les téléchargements ne sont pas configurés sur cette installation.",
  "Failed to delete the export":
    "Impossible de supprimer l'export",
  "Failed to read the export":
    "Impossible de lire l'export",
  "Failed to start the export":
    "Impossible de lancer l'export",
  "Only the workspace owner can export the workspace's data.":
    "Seul le propriétaire de l'espace de travail peut exporter ses données.",
  "This download link has expired. Get a new one in Settings → Data export.":
    "Ce lien de téléchargement a expiré. Obtenez-en un nouveau dans Paramètres → Export des données.",
  "This export has expired. Start a new one.":
    "Cet export a expiré. Lancez-en un nouveau.",
  "This export is not ready to download.":
    "Cet export n'est pas encore prêt à être téléchargé.",
  "This export is still running. Delete it once it has finished.":
    "Cet export est toujours en cours. Supprimez-le une fois terminé.",
  "This install has no object storage, so the workspace's data cannot be exported.":
    "Cette installation n'a pas de stockage d'objets : les données de l'espace de travail ne peuvent donc pas être exportées.",
  'This workspace has private files of other members, so its data cannot be exported as a whole.':
    "Cet espace de travail contient des fichiers privés d'autres membres : ses données ne peuvent donc pas être exportées en bloc.",
};
