// The owner's data export (Settings → Data export: rust/modules/core-team/src/exports),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "An export of this workspace is already in progress.":
    "Ya hay una exportación de este espacio de trabajo en curso.",
  "Downloads are not configured on this install.":
    "Las descargas no están configuradas en esta instalación.",
  "Failed to delete the export":
    "No se ha podido eliminar la exportación",
  "Failed to read the export":
    "No se ha podido leer la exportación",
  "Failed to start the export":
    "No se ha podido iniciar la exportación",
  "Only the workspace owner can export the workspace's data.":
    "Solo el propietario del espacio de trabajo puede exportar sus datos.",
  "This download link has expired. Get a new one in Settings → Data export.":
    "Este enlace de descarga ha caducado. Obtén uno nuevo en Configuración → Exportación de datos.",
  "This export has expired. Start a new one.":
    "Esta exportación ha caducado. Inicia una nueva.",
  "This export is not ready to download.":
    "Esta exportación aún no está lista para descargar.",
  "This export is still running. Delete it once it has finished.":
    "Esta exportación sigue en curso. Elimínala cuando haya terminado.",
  "This install has no object storage, so the workspace's data cannot be exported.":
    "Esta instalación no tiene almacenamiento de objetos, así que no se pueden exportar los datos del espacio de trabajo.",
  'This workspace has private files of other members, so its data cannot be exported as a whole.':
    'Este espacio de trabajo tiene archivos privados de otros miembros, así que sus datos no se pueden exportar en conjunto.',
};
