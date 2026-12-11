// WeldDrive's public file links and settings: API error messages
// (rust/modules/core-files/src/links.rs), merged with the other api-errors*.ts
// by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "Downloads are turned off for this link": "Les téléchargements sont désactivés pour ce lien",
  "Failed to load WeldDrive settings": "Impossible de charger les paramètres de WeldDrive",
  "Failed to load the public link": "Impossible de charger le lien public",
  "Failed to save the public link": "Impossible d’enregistrer le lien public",
  "Failed to turn off the public link": "Impossible de désactiver le lien public",
  "Failed to update WeldDrive settings": "Impossible de mettre à jour les paramètres de WeldDrive",
  "Only a file uploaded to WeldDrive can get a public link": "Seul un fichier importé dans WeldDrive peut avoir un lien public",
  "Public links are not configured": "Les liens publics ne sont pas configurés",
  "This link does not exist": "Ce lien n’existe pas",
  "This link has expired": "Ce lien a expiré",
  "This link has no password": "Ce lien n’a pas de mot de passe",
  "This link needs its password": "Ce lien nécessite son mot de passe",
  "allowDownload must be true or false": "allowDownload doit être true ou false",
  "allowPublicLinks must be true or false": "allowPublicLinks doit être true ou false",
  "expiresAt must be a date or null": "expiresAt doit être une date ou null",
  "expiresAt must be an ISO date and time": "expiresAt doit être une date et une heure ISO",
  "expiresAt must be in the future": "expiresAt doit être dans le futur",
  "password must be text or null": "password doit être du texte ou null",
  "password must be {0} to {1} characters": "password doit comporter entre {0} et {1} caractères",
};
