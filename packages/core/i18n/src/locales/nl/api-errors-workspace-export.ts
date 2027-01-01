// The owner's data export (Settings → Data export: rust/modules/core-team/src/exports),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "An export of this workspace is already in progress.":
    "Er loopt al een export van deze werkruimte.",
  "Downloads are not configured on this install.":
    "Downloads zijn op deze installatie niet ingesteld.",
  "Failed to delete the export":
    "Kan de export niet verwijderen",
  "Failed to read the export":
    "Kan de export niet lezen",
  "Failed to start the export":
    "Kan de export niet starten",
  "Only the workspace owner can export the workspace's data.":
    "Alleen de eigenaar van de werkruimte kan de data van de werkruimte exporteren.",
  "This download link has expired. Get a new one in Settings → Data export.":
    "Deze downloadlink is verlopen. Vraag een nieuwe aan via Instellingen → Data-export.",
  "This export has expired. Start a new one.":
    "Deze export is verlopen. Start een nieuwe.",
  "This export is not ready to download.":
    "Deze export is nog niet klaar om te downloaden.",
  "This export is still running. Delete it once it has finished.":
    "Deze export loopt nog. Verwijder hem als hij klaar is.",
  "This install has no object storage, so the workspace's data cannot be exported.":
    "Deze installatie heeft geen objectopslag, dus de data van de werkruimte kan niet worden geëxporteerd.",
  'This workspace has private files of other members, so its data cannot be exported as a whole.':
    'In deze werkruimte staan privébestanden van andere leden. Daarom kun je de data niet als geheel exporteren.',
};
