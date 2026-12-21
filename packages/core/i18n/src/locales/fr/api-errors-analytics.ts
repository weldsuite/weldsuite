// App analytics' API error messages (ADR EVT-023: rust/crates/analytics/src/error.rs
// and /v1/analytics in rust/modules/external-api/src/analytics.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "range must be a preset such as last_30_days, or YYYY-MM-DD..YYYY-MM-DD":
    "range doit être une période prédéfinie comme last_30_days, ou AAAA-MM-JJ..AAAA-MM-JJ",
  "A custom range must start on or before its last day and span at most ten years":
    "Une période personnalisée doit commencer au plus tard le dernier jour et couvrir au plus dix ans",
  "metrics must list from 1 to 25 metrics":
    "metrics doit contenir de 1 à 25 métriques",
  "limit must be from 1 to 100":
    "limit doit être compris entre 1 et 100",
  "Unknown metric {0}":
    "Métrique inconnue {0}",
  "Metric {0} can't be grouped by {1}":
    "La métrique {0} ne peut pas être regroupée par {1}",
  "Metric {0} has no filter {1}":
    "La métrique {0} n’a pas de filtre {1}",
  "Your plan does not include this analytics feature.":
    "Votre abonnement n’inclut pas cette fonction d’analytique.",
  "This range is older than the history your plan includes.":
    "Cette période est plus ancienne que l’historique inclus dans votre abonnement.",
  "Missing required permission for: {0}":
    "Permission requise manquante pour : {0}",
  "{0} may be given once":
    "{0} ne peut être indiqué qu’une fois",
  "compare must be true or false":
    "compare doit valoir true ou false",
  "limit must be a whole number":
    "limit doit être un nombre entier",
  "Unknown app {0}; analytics covers {1}":
    "Application inconnue {0} ; l’analytique couvre {1}",
  "groupBy, limit and filters go with metric, or inside metrics":
    "groupBy, limit et filters vont avec metric, ou dans metrics",
  "Metric {0} is not one of {1}'s; ask one app at a time":
    "La métrique {0} n’appartient pas à {1} ; demandez une application à la fois",
  "Name the app, or ask for its metrics by id":
    "Nommez l’application, ou demandez ses métriques par id",
};
