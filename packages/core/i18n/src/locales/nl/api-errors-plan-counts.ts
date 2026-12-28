// What a plan refuses past one of its counts (email domains, DNS zones, …:
// rust/crates/core-domain/src/plan_counts.rs), and that it has no API keys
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
  "Your plan's limit for email domains is {0}. Delete one or choose a larger plan to add another.":
    "De limiet voor e-maildomeinen van je abonnement is {0}. Verwijder er een of kies een groter abonnement om er nog een toe te voegen.",
  "Your plan's limit for DNS zones is {0}. Delete one or choose a larger plan to add another.":
    "De limiet voor DNS-zones van je abonnement is {0}. Verwijder er een of kies een groter abonnement om er nog een toe te voegen.",
  "Your plan's limit for active workflows is {0}. Pause one or choose a larger plan to switch on another.":
    "De limiet voor actieve workflows van je abonnement is {0}. Pauzeer er een of kies een groter abonnement om er nog een aan te zetten.",
  "Your plan's limit for social profiles is {0}. Delete one or choose a larger plan to add another.":
    "De limiet voor sociale profielen van je abonnement is {0}. Verwijder er een of kies een groter abonnement om er nog een toe te voegen.",
  "Your plan's limit for warehouses is {0}. Delete one or choose a larger plan to add another.":
    "De limiet voor magazijnen van je abonnement is {0}. Verwijder er een of kies een groter abonnement om er nog een toe te voegen.",
  "Your plan's limit for online stores is {0}. Delete one or choose a larger plan to add another.":
    "De limiet voor webwinkels van je abonnement is {0}. Verwijder er een of kies een groter abonnement om er nog een toe te voegen.",
  "Your plan's limit for companies is {0}. Delete one or choose a larger plan to add another.":
    "De limiet voor bedrijven van je abonnement is {0}. Verwijder er een of kies een groter abonnement om er nog een toe te voegen.",
  "Your plan's limit for bank connections is {0}. Remove one or choose a larger plan to add another.":
    "De limiet voor bankkoppelingen van je abonnement is {0}. Verwijder er een of kies een groter abonnement om er nog een toe te voegen.",
  "This isn't included in your plan. Choose a larger plan to add it.":
    "Dit zit niet in je abonnement. Kies een groter abonnement om het toe te voegen.",
};
