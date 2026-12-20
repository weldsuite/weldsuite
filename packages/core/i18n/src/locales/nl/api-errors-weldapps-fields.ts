// Custom fields a WeldApp declares: the install and consent API error messages
// (rust/modules/core-apps/src/apps.rs), merged with the other api-errors*.ts
// by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "Adding this app's custom fields needs the settings:manage permission":
    "Voor het toevoegen van de aangepaste velden van deze app is het recht settings:manage nodig",
  "approvedCustomFields must be custom fields the app declares":
    "approvedCustomFields moeten aangepaste velden zijn die de app declareert",
  "approvedCustomFields must cover all custom fields the app declares":
    "approvedCustomFields moeten alle aangepaste velden bevatten die de app declareert",
};
