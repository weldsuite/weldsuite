/** The addresses of WeldInsights. */

/** The reports list, which is the app's first page. */
export const INSIGHTS_PATH = '/weldinsights';
/** The headline numbers of every app. */
export const OVERVIEW_PATH = '/weldinsights/overview';
export const REPORTS_PATH = '/weldinsights/reports';

export const reportPath = (reportId: string) => `${REPORTS_PATH}/${reportId}`;

/** The chart builder: for a new chart, or for `chartId`. */
export const builderPath = (reportId: string, chartId?: string) => {
  const path = `${reportPath(reportId)}/builder`;
  return chartId ? `${path}?chart=${encodeURIComponent(chartId)}` : path;
};
