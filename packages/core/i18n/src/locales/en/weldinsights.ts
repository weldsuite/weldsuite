/**
 * WeldInsights: the cross-app dashboard (apps/web/platform/app/weldinsights) and the
 * link to it from every app's Analytics page (apps/web/platform/components/analytics).
 * Metric labels, range names and the "vs previous period" text come from `analytics`.
 */
export const weldinsights = {
  title: 'WeldInsights',
  description: 'The headline numbers of every app you use, next to the previous period.',
  noAccess: 'You do not have access to WeldInsights.',
  /** Link on each section to the app's own Analytics page; {app} is the app's name. */
  openAnalytics: 'All {app} analytics',
  /** A section whose numbers could not be loaded; {app} is the app's name. */
  sectionError: 'The numbers of {app} could not be loaded.',
  sectionEmpty: 'No activity in this range.',
  empty: {
    title: 'No numbers to show yet',
    description:
      'WeldInsights shows an app once it is installed and your role lets you read its Analytics. Ask a workspace admin if you expected to see more here.',
  },
  /** Quiet links on every app's Analytics page. */
  shellLink: {
    discover: "See every app's numbers in WeldInsights",
    open: 'Open WeldInsights',
  },
};
