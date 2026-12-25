// How many mail addresses and shared mailboxes a plan for private people
// allows (rust/modules/mail/src/routes/mail_limits.rs), and that it has no API keys
// (rust/modules/core-platform/src/groups/api_keys.rs), merged with the other
// api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "Your plan's limit for email addresses is {0}. Delete one or choose a larger plan to add another.":
    "De limiet voor e-mailadressen van je abonnement is {0}. Verwijder er een of kies een groter abonnement om er nog een toe te voegen.",
  "Your plan's limit for shared mailboxes is {0}. Make another one private first.":
    "De limiet voor gedeelde mailboxen van je abonnement is {0}. Maak eerst een andere privé.",
  "Shared mailboxes aren't included in your plan.":
    "Gedeelde mailboxen zitten niet in je abonnement.",
  "API keys aren't included in your plan.":
    "API-sleutels zitten niet in je abonnement.",
};
