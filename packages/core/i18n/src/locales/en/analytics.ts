/**
 * The analytics overview every app shares (apps/web/platform/components/analytics): range names,
 * texts of the page shell, and `metrics`, which the apps fill with the label of each metric of
 * their catalogue, keyed by the catalogue's `labelKey` (`crm.wonValue`).
 */
/** The label of each metric by its catalogue `labelKey`: `crm.wonValue` is `metrics.crm.wonValue`. */
export interface AnalyticsMetricLabels {
  [key: string]: string | AnalyticsMetricLabels;
}

export const analytics = {
  title: 'Analytics',
  ranges: {
    today: 'Today',
    yesterday: 'Yesterday',
    last_7_days: 'Last 7 days',
    last_14_days: 'Last 14 days',
    last_30_days: 'Last 30 days',
    last_90_days: 'Last 90 days',
    last_180_days: 'Last 180 days',
    last_365_days: 'Last 365 days',
    this_week: 'This week',
    last_week: 'Last week',
    this_month: 'This month',
    last_month: 'Last month',
    this_quarter: 'This quarter',
    last_quarter: 'Last quarter',
    this_year: 'This year',
    last_year: 'Last year',
    all_time: 'All time',
  },
  customRange: 'Custom range',
  compare: 'Compare with previous period',
  vsPrevious: 'vs previous period',
  previousPeriod: 'Previous period',
  asOf: 'As of',
  refresh: 'Refresh',
  description: '{range} ({timeZone} time)',
  descriptionCompare: '{range}, compared with {previous} ({timeZone} time)',
  empty: {
    title: 'No numbers in this range',
    description: 'There was no activity in this range. Pick another range.',
  },
  loadError: 'The analytics could not be loaded.',
  limited: 'Your plan keeps a limited history, so these numbers start on {from}.',
  chartLabel: '{metric} over time',
  breakdownTitle: '{metric} by {dimension}',
  noRows: 'Nothing to show for this range',
  other: 'Other',
  /** A breakdown row for the records that have no value for the dimension (key `none`). */
  notSet: 'Not set',
  /** Under a KPI that counts what is open now, not what happened in the range. */
  nowHint: 'Right now, whatever the range',
  dimensions: {
    owner: 'owner',
    stage: 'stage',
    source: 'source',
    status: 'status',
    channel: 'channel',
    priority: 'priority',
    team: 'team',
    type: 'type',
    category: 'category',
    currency: 'currency',
    pipeline: 'pipeline',
    mailbox: 'mailbox',
    hour_of_day: 'hour of day',
  },
  metrics: {
    /** WeldCRM (`rust/crates/crm-domain/src/analytics`). */
    crm: {
      wonValue: 'Won value',
      dealsWon: 'Deals won',
      winRate: 'Win rate',
      averageDealSize: 'Average deal size',
      salesCycle: 'Sales cycle',
      openPipelineValue: 'Open pipeline',
      newLeads: 'New leads',
      leadConversionRate: 'Lead conversion',
      activitiesCompleted: 'Activities completed',
    },
    /** WeldMail (`rust/crates/mail-domain/src/analytics`). */
    mail: {
      received: 'Received',
      sent: 'Sent',
      firstReplyTime: 'First reply time',
      unansweredThreads: 'Unanswered threads',
    },
  } as AnalyticsMetricLabels,
};
