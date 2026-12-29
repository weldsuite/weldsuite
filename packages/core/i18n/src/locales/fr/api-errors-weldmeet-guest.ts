// WeldMeet's guest routes (rust/modules/meet/src/guest.rs, /public/meet) and settings (settings.rs), merged with the
// other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "Guest access is not configured": "L'accès des invités n'est pas configuré",
  "This meeting is restricted to workspace members": "Cette réunion est réservée aux membres de l'espace de travail",
  "You are no longer in this meeting": "Vous ne faites plus partie de cette réunion",
  "You are not invited to this meeting": "Vous n'êtes pas invité à cette réunion",
  "Wait for the host to let you in": "Attendez que l'organisateur vous fasse entrer",
  "This name can't be used in this meeting": "Ce nom ne peut pas être utilisé dans cette réunion",
  "Failed to fetch meeting settings": "Échec de la récupération des paramètres de réunion",
  "Failed to update meeting settings": "Échec de la mise à jour des paramètres de réunion",
};
