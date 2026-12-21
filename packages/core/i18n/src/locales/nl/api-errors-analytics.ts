// App analytics' API error messages (ADR EVT-023: rust/crates/analytics/src/error.rs
// and /v1/analytics in rust/modules/external-api/src/analytics.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "range must be a preset such as last_30_days, or YYYY-MM-DD..YYYY-MM-DD":
    "range moet een voorinstelling zijn zoals last_30_days, of JJJJ-MM-DD..JJJJ-MM-DD",
  "A custom range must start on or before its last day and span at most ten years":
    "Een eigen periode moet beginnen op of voor de laatste dag en mag hoogstens tien jaar beslaan",
  "metrics must list from 1 to 25 metrics":
    "metrics moet 1 tot 25 metrics bevatten",
  "limit must be from 1 to 100":
    "limit moet tussen 1 en 100 liggen",
  "Unknown metric {0}":
    "Onbekende metric {0}",
  "Metric {0} can't be grouped by {1}":
    "Metric {0} kan niet worden gegroepeerd op {1}",
  "Metric {0} has no filter {1}":
    "Metric {0} heeft geen filter {1}",
  "Your plan does not include this analytics feature.":
    "Je abonnement bevat deze analysefunctie niet.",
  "This range is older than the history your plan includes.":
    "Deze periode ligt verder terug dan de geschiedenis die je abonnement bevat.",
  "Missing required permission for: {0}":
    "Vereiste rechten ontbreken voor: {0}",
  "{0} may be given once":
    "{0} mag maar één keer worden opgegeven",
  "compare must be true or false":
    "compare moet true of false zijn",
  "limit must be a whole number":
    "limit moet een geheel getal zijn",
  "Unknown app {0}; analytics covers {1}":
    "Onbekende app {0}; analytics omvat {1}",
  "groupBy, limit and filters go with metric, or inside metrics":
    "groupBy, limit en filters horen bij metric, of in metrics",
  "Metric {0} is not one of {1}'s; ask one app at a time":
    "Metric {0} hoort niet bij {1}; vraag één app tegelijk",
  "Name the app, or ask for its metrics by id":
    "Noem de app, of vraag de metrics op id",
};
