// Custom fields a WeldApp declares: the install and consent API error messages
// (rust/modules/core-apps/src/apps.rs), merged with the other api-errors*.ts
// by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "Adding this app's custom fields needs the settings:manage permission":
    "Para añadir los campos personalizados de esta aplicación se necesita el permiso settings:manage",
  "approvedCustomFields must be custom fields the app declares":
    "approvedCustomFields deben ser campos personalizados que declara la aplicación",
  "approvedCustomFields must cover all custom fields the app declares":
    "approvedCustomFields deben incluir todos los campos personalizados que declara la aplicación",
};
