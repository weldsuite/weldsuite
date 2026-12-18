// App analytics' API error messages (ADR EVT-023: rust/crates/analytics/src/error.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "range must be a preset such as last_30_days, or YYYY-MM-DD..YYYY-MM-DD":
    "range debe ser un periodo predefinido como last_30_days, o AAAA-MM-DD..AAAA-MM-DD",
  "A custom range must start on or before its last day and span at most ten years":
    "Un periodo personalizado debe empezar el último día o antes y abarcar como máximo diez años",
  "metrics must list from 1 to 25 metrics":
    "metrics debe incluir de 1 a 25 métricas",
  "limit must be from 1 to 100":
    "limit debe estar entre 1 y 100",
  "Unknown metric {0}":
    "Métrica desconocida {0}",
  "Metric {0} can't be grouped by {1}":
    "La métrica {0} no se puede agrupar por {1}",
  "Metric {0} has no filter {1}":
    "La métrica {0} no tiene el filtro {1}",
  "Your plan does not include this analytics feature.":
    "Tu plan no incluye esta función de analíticas.",
  "This range is older than the history your plan includes.":
    "Este periodo es anterior al historial que incluye tu plan.",
};
