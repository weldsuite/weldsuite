// How many mail addresses and shared mailboxes a plan for private people
// allows (rust/modules/mail/src/routes/mail_limits.rs), and that it has no API keys
// (rust/modules/core-platform/src/groups/api_keys.rs), merged with the other
// api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "Your plan's limit for email addresses is {0}. Delete one or choose a larger plan to add another.":
    "El límite de direcciones de correo de tu plan es {0}. Elimina una o elige un plan mayor para añadir otra.",
  "Your plan's limit for shared mailboxes is {0}. Make another one private first.":
    "El límite de buzones compartidos de tu plan es {0}. Haz privado otro primero.",
  "Shared mailboxes aren't included in your plan.":
    "Los buzones compartidos no están incluidos en tu plan.",
  "API keys aren't included in your plan.":
    "Las claves de API no están incluidas en tu plan.",
};
