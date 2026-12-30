/**
 * WeldInsights: reports with charts from every app, the overview of every app's headline
 * numbers (apps/web/platform/app/weldinsights) and the link to it from every app's Analytics page (apps/web/platform/components/analytics).
 * Metric labels, range names and the "vs previous period" text come from `analytics`.
 */
export const weldinsights = {
  title: 'WeldInsights',
  description: 'The headline numbers of every app you use, next to the previous period.',
  noAccess: 'You do not have access to WeldInsights.',
  /** The headline numbers of every app, on a page of their own. */
  overview: 'Overview',
  /** Saved reports with their charts; what they share with WeldFlow's reports is in `projects.analyticsReports`. */
  reports: {
    title: 'Reports',
    /** Heading of the saved reports in the sidebar. */
    saved: 'Saved reports',
    titlePlaceholder: 'e.g. Business overview',
    emptyDescription: 'Make a report with charts from all your apps next to each other.',
    noChartsDescription: 'Add your first chart. Its numbers can come from any app you use.',
    editChart: 'Edit Chart',
    /** Label of a chart's menu for screen readers; {title} is the chart's title. */
    chartActions: 'Actions for {title}',
    loadError: 'The reports could not be loaded.',
    readOnly: 'You cannot change this report. Only who made it or an admin can.',
    planRequired: 'Making your own reports is part of the Business plan. Your numbers stay visible in the overview and in every app.',
  },
  /** A chart in a report or in the builder's preview; {app} is the app's name. */
  chart: {
    noAccess: 'You do not have access to the numbers of {app}.',
  },
  builder: {
    chartType: 'Chart type',
    chartTypes: {
      number: 'Number',
      'line-chart': 'Line chart',
      'area-chart': 'Area chart',
      'bar-multiple': 'Bar chart',
      'bar-mixed': 'Horizontal bar chart',
      'pie-label': 'Pie chart',
      'pie-donut': 'Donut chart',
      'radar-lines': 'Radar chart',
      'radial-simple': 'Radial chart',
    },
    titlePlaceholder: 'e.g. New leads by source',
    app: 'App',
    chooseApp: 'Choose an app',
    appRequired: 'Choose an app',
    /** Group By: only the total, without its course over time. */
    noGrouping: 'Total only',
    showLabels: 'Show Labels',
    chartNotFound: 'This chart no longer exists.',
  },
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
