// What a plan refuses past one of its counts (email domains, DNS zones, …:
// rust/crates/core-domain/src/plan_counts.rs), and that it has no API keys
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
  "Your plan's limit for email domains is {0}. Delete one or choose a larger plan to add another.":
    "El límite de dominios de correo de tu plan es {0}. Elimina uno o elige un plan mayor para añadir otro.",
  "Your plan's limit for DNS zones is {0}. Delete one or choose a larger plan to add another.":
    "El límite de zonas DNS de tu plan es {0}. Elimina una o elige un plan mayor para añadir otra.",
  "Your plan's limit for active workflows is {0}. Pause one or choose a larger plan to switch on another.":
    "El límite de flujos de trabajo activos de tu plan es {0}. Pausa uno o elige un plan mayor para activar otro.",
  "Your plan's limit for social profiles is {0}. Delete one or choose a larger plan to add another.":
    "El límite de perfiles sociales de tu plan es {0}. Elimina uno o elige un plan mayor para añadir otro.",
  "Your plan's limit for warehouses is {0}. Delete one or choose a larger plan to add another.":
    "El límite de almacenes de tu plan es {0}. Elimina uno o elige un plan mayor para añadir otro.",
  "Your plan's limit for online stores is {0}. Delete one or choose a larger plan to add another.":
    "El límite de tiendas online de tu plan es {0}. Elimina una o elige un plan mayor para añadir otra.",
  "Your plan's limit for companies is {0}. Delete one or choose a larger plan to add another.":
    "El límite de empresas de tu plan es {0}. Elimina una o elige un plan mayor para añadir otra.",
  "Your plan's limit for bank connections is {0}. Remove one or choose a larger plan to add another.":
    "El límite de conexiones bancarias de tu plan es {0}. Elimina una o elige un plan mayor para añadir otra.",
  "This isn't included in your plan. Choose a larger plan to add it.":
    "Esto no está incluido en tu plan. Elige un plan mayor para añadirlo.",
};
