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
  rangeCompare: '{range}, compared with {previous}',
  /** `{range}` is a range, or `rangeCompare`; only for a member in another time zone than the workspace. */
  description: '{range} ({timeZone} time)',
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
  /** WeldCRM's own parts of its overview. */
  weldcrm: {
    wonAndLost: 'Won and lost deals',
    won: 'Won',
    lost: 'Lost',
    owner: 'Owner',
    allOwners: 'All owners',
    formerMember: 'Former member',
    stageConversionHint: 'Deals that entered each stage in this range and moved on since.',
    movedOn: '{count} of {total}',
  },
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
    warehouse: 'warehouse',
    picker: 'picker',
    form: 'form',
    sender: 'sender',
    product: 'product',
    country: 'country',
    campaign: 'campaign',
    label: 'label',
    department: 'department',
    employment_type: 'employment type',
    leave_type: 'leave type',
    account: 'ad account',
    objective: 'objective',
    direction: 'direction',
    member: 'member',
    organizer: 'organizer',
    meeting_type: 'meeting type',
    booking_page: 'booking page',
    calendar: 'calendar',
    event_type: 'event type',
    repository: 'repository',
    author: 'author',
    assignee: 'assignee',
    space: 'space',
    channel_type: 'channel type',
    lead_kind: 'lead type',
    list: 'list',
    industry: 'industry',
  },
  metrics: {
    /** WeldCRM (`rust/crates/crm-domain/src/analytics`). */
    crm: {
      wonValue: 'Won value',
      dealsWon: 'Deals won',
      dealsLost: 'Deals lost',
      winRate: 'Win rate',
      averageDealSize: 'Average deal size',
      salesCycle: 'Sales cycle',
      stageConversion: 'Stage conversion',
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
    /** WeldStash (`rust/crates/stash-domain/src/analytics`). */
    stash: {
      unitsIn: 'Units in',
      unitsOut: 'Units out',
      stockAdjustments: 'Stock adjustments',
      pickListsCompleted: 'Pick lists completed',
      pickTime: 'Pick time',
      stockValue: 'Stock value',
      lowStockItems: 'Low stock items',
      outOfStockItems: 'Out of stock items',
    },
    /** WeldForms (`rust/crates/forms-domain/src/analytics`). */
    forms: {
      responses: 'Responses',
      started: 'Started',
      completionRate: 'Completion rate',
      timeToComplete: 'Time to complete',
    },
    /** WeldSign (`rust/crates/sign-domain/src/analytics`). */
    sign: {
      sent: 'Sent',
      completed: 'Completed',
      declined: 'Declined',
      timeToSign: 'Time to sign',
      outstanding: 'Outstanding',
    },
    /** WeldCommerce (`rust/crates/commerce-domain/src/analytics.rs`). */
    commerce: {
      revenue: 'Revenue',
      orders: 'Orders',
      averageOrderValue: 'Average order value',
      productRevenue: 'Product revenue',
      unitsSold: 'Units sold',
      refunds: 'Refunds',
      cancellationRate: 'Cancellation rate',
      awaitingFulfilment: 'Awaiting fulfilment',
    },
    /** WeldReach (`rust/crates/reach-domain/src/analytics.rs`). */
    reach: {
      sent: 'Emails sent',
      replies: 'Replies',
      interested: 'Interested replies',
      replyRate: 'Reply rate',
      bounceRate: 'Bounce rate',
      unsubscribed: 'Unsubscribed',
    },
    /** WeldHR (`rust/crates/hr-domain/src/analytics.rs`). */
    hr: {
      headcount: 'Headcount',
      newHires: 'New hires',
      leavers: 'Leavers',
      absenceRate: 'Sickness absence',
      sickReports: 'Sick reports',
      leaveDays: 'Leave days',
    },
    /** WeldAds (`rust/crates/ads-domain/src/analytics.rs`). */
    ads: {
      campaignsCreated: 'Campaigns created',
      activeCampaigns: 'Active campaigns',
      dailyBudget: 'Daily budget',
      lifetimeBudget: 'Lifetime budget',
    },
    /** WeldCall (`rust/crates/call-domain/src/analytics.rs`). */
    call: {
      calls: 'Calls',
      talkMinutes: 'Talk time (minutes)',
      callLength: 'Call length',
      answerRate: 'Answer rate',
      missed: 'Missed calls',
      waitTime: 'Wait time',
    },
    /** WeldMeet (`rust/crates/meet-domain/src/analytics.rs`). */
    meet: {
      meetings: 'Meetings',
      minutes: 'Meeting time (minutes)',
      length: 'Meeting length',
      participants: 'Participants',
      recorded: 'Recorded meetings',
    },
    /** WeldCalendar (`rust/crates/calendar-domain/src/analytics.rs`). */
    calendar: {
      bookings: 'Bookings made',
      appointments: 'Appointments',
      bookedMinutes: 'Booked time (minutes)',
      cancellationRate: 'Cancellation rate',
      events: 'Events',
      eventMinutes: 'Event time (minutes)',
    },
    /** WeldMerge (`rust/crates/merge-domain/src/analytics.rs`). */
    merge: {
      opened: 'Pull requests opened',
      merged: 'Pull requests merged',
      timeToMerge: 'Time to merge',
      openPullRequests: 'Open pull requests',
      issuesCompleted: 'Issues completed',
      issueTime: 'Time to complete an issue',
      openIssues: 'Open issues',
    },
    /** WeldKnow (`rust/crates/know-domain/src/analytics.rs`). */
    know: {
      pagesCreated: 'Pages created',
      edits: 'Edits',
      pages: 'Pages',
      stalePages: 'Pages to review',
    },
    /** WeldChat (`rust/crates/chat-domain/src/analytics.rs`). */
    chat: {
      messages: 'Messages',
      replies: 'Replies in threads',
      files: 'Files shared',
      calls: 'Calls',
      callMinutes: 'Call time (minutes)',
    },
    /** WeldData (`rust/crates/data-domain/src/analytics.rs`). */
    data: {
      leadsSaved: 'Leads saved',
      converted: 'Converted to WeldCRM',
      conversionRate: 'Conversion rate',
      enrichments: 'Enrichments',
      credits: 'Credits used',
    },
  } as AnalyticsMetricLabels,
  /** Labels of the rows a breakdown keys by a raw value (WeldStash's adjustment `type`). */
  adjustmentTypes: {
    increase: 'Increase',
    decrease: 'Decrease',
    correction: 'Correction',
    damage: 'Damage',
    return: 'Return',
    received: 'Received',
    shipped: 'Shipped',
    cycle_count: 'Cycle count',
  },
  /** Labels of the rows that other breakdowns key by a raw value, by dimension. */
  rowLabels: {
    direction: {
      inbound: 'Inbound',
      outbound: 'Outbound',
    },
    meetingType: {
      video: 'Video',
      audio: 'Audio only',
    },
    eventType: {
      meeting: 'Meeting',
      call: 'Call',
      appointment: 'Appointment',
      event: 'Event',
      reminder: 'Reminder',
      other: 'Other',
    },
    channel: {
      dm: 'Direct messages',
    },
    channelType: {
      public: 'Public channels',
      private: 'Private channels',
      dm: 'Direct messages',
      entity: 'Record chats',
    },
  },
};
