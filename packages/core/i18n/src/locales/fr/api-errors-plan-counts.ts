// How many mail addresses and shared mailboxes a plan for private people
// allows (rust/modules/mail/src/routes/mail_limits.rs), and that it has no API keys
// (rust/modules/core-platform/src/groups/api_keys.rs), merged with the other
// api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "Your plan's limit for email addresses is {0}. Delete one or choose a larger plan to add another.":
    "La limite d'adresses e-mail de votre abonnement est de {0}. Supprimez-en une ou choisissez un abonnement supérieur pour en ajouter une autre.",
  "Your plan's limit for shared mailboxes is {0}. Make another one private first.":
    "La limite de boîtes mail partagées de votre abonnement est de {0}. Rendez-en d'abord une autre privée.",
  "Shared mailboxes aren't included in your plan.":
    "Les boîtes mail partagées ne sont pas incluses dans votre abonnement.",
  "API keys aren't included in your plan.":
    "Les clés API ne sont pas incluses dans votre abonnement.",
};
