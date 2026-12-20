// Custom fields a WeldApp declares: the install and consent API error messages
// (rust/modules/core-apps/src/apps.rs), merged with the other api-errors*.ts
// by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "Adding this app's custom fields needs the settings:manage permission":
    "L’ajout des champs personnalisés de cette app nécessite l’autorisation settings:manage",
  "approvedCustomFields must be custom fields the app declares":
    "approvedCustomFields doit contenir des champs personnalisés que l’app déclare",
  "approvedCustomFields must cover all custom fields the app declares":
    "approvedCustomFields doit couvrir tous les champs personnalisés que l’app déclare",
};
