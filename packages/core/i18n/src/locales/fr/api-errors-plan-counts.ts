// What a plan refuses past one of its counts (email domains, DNS zones, …:
// rust/crates/core-domain/src/plan_counts.rs), and that it has no API keys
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
  "Your plan's limit for email domains is {0}. Delete one or choose a larger plan to add another.":
    "La limite de domaines e-mail de votre abonnement est de {0}. Supprimez-en un ou choisissez un abonnement supérieur pour en ajouter un autre.",
  "Your plan's limit for DNS zones is {0}. Delete one or choose a larger plan to add another.":
    "La limite de zones DNS de votre abonnement est de {0}. Supprimez-en une ou choisissez un abonnement supérieur pour en ajouter une autre.",
  "Your plan's limit for active workflows is {0}. Pause one or choose a larger plan to switch on another.":
    "La limite de workflows actifs de votre abonnement est de {0}. Mettez-en un en pause ou choisissez un abonnement supérieur pour en activer un autre.",
  "Your plan's limit for social profiles is {0}. Delete one or choose a larger plan to add another.":
    "La limite de profils sociaux de votre abonnement est de {0}. Supprimez-en un ou choisissez un abonnement supérieur pour en ajouter un autre.",
  "Your plan's limit for warehouses is {0}. Delete one or choose a larger plan to add another.":
    "La limite d'entrepôts de votre abonnement est de {0}. Supprimez-en un ou choisissez un abonnement supérieur pour en ajouter un autre.",
  "Your plan's limit for online stores is {0}. Delete one or choose a larger plan to add another.":
    "La limite de boutiques en ligne de votre abonnement est de {0}. Supprimez-en une ou choisissez un abonnement supérieur pour en ajouter une autre.",
  "Your plan's limit for companies is {0}. Delete one or choose a larger plan to add another.":
    "La limite d'entreprises de votre abonnement est de {0}. Supprimez-en une ou choisissez un abonnement supérieur pour en ajouter une autre.",
  "Your plan's limit for bank connections is {0}. Remove one or choose a larger plan to add another.":
    "La limite de connexions bancaires de votre abonnement est de {0}. Supprimez-en une ou choisissez un abonnement supérieur pour en ajouter une autre.",
  "This isn't included in your plan. Choose a larger plan to add it.":
    "Ceci n'est pas inclus dans votre abonnement. Choisissez un abonnement supérieur pour l'ajouter.",
};
