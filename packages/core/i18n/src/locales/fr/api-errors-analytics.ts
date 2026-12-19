// App analytics' API error messages (ADR EVT-023: rust/crates/analytics/src/error.rs),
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
};
