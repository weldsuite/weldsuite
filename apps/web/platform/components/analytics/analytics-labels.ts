/** The shape of `t.analytics.metrics`: labels by `labelKey`, nested by the dots in it. */
export interface AnalyticsMetricLabels {
  [key: string]: string | AnalyticsMetricLabels;
}

/**
 * The label of a metric from `t.analytics.metrics`, by the catalogue's
 * `labelKey` (`crm.wonValue` is `metrics.crm.wonValue`; a flat key with the
 * dots in it reads too). A metric nobody wrote a label for shows its id.
 */
export function metricLabel(labels: AnalyticsMetricLabels, labelKey: string, id: string): string {
  const flat = labels[labelKey];
  if (typeof flat === 'string') return flat;
  let node: string | AnalyticsMetricLabels | undefined = labels;
  for (const part of labelKey.split('.')) {
    if (node === undefined || typeof node === 'string') return id;
    node = node[part];
  }
  return typeof node === 'string' ? node : id;
}

/** A dimension's name from `t.analytics.dimensions`, or the dimension's key when it has none. */
export function dimensionLabel(dimensions: Readonly<Record<string, string>>, dimension: string): string {
  return Object.hasOwn(dimensions, dimension) ? (dimensions[dimension] as string) : dimension;
}
