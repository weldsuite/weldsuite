// WeldMeet's guest routes (rust/modules/meet/src/guest.rs, /public/meet) and settings (settings.rs), merged with the
// other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "Guest access is not configured": "Toegang voor gasten is niet geconfigureerd",
  "This meeting is restricted to workspace members": "Deze vergadering is alleen voor leden van de werkruimte",
  "You are no longer in this meeting": "Je maakt geen deel meer uit van deze vergadering",
  "You are not invited to this meeting": "Je bent niet uitgenodigd voor deze vergadering",
  "Wait for the host to let you in": "Wacht tot de organisator je binnenlaat",
  "This name can't be used in this meeting": "Deze naam kan niet worden gebruikt in deze vergadering",
  "Failed to fetch meeting settings": "Ophalen van de vergaderinstellingen mislukt",
  "Failed to update meeting settings": "Bijwerken van de vergaderinstellingen mislukt",
};
