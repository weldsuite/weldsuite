// i18n-ignore-file: flag-gated internal design gallery; the sample specs are editable JSON, not product copy
/**
 * Sample specs for the chat visuals gallery: one per visual type and chart
 * kind, shaped like what the AI sends (`show_*` tool input plus `type`).
 * They double as test fixtures for the renderers.
 */

import type { ChatVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';

export type ExampleKey =
  | 'bar'
  | 'stackedBar'
  | 'horizontalBar'
  | 'line'
  | 'area'
  | 'pie'
  | 'donut'
  | 'stats'
  | 'table'
  | 'records'
  | 'companies'
  | 'people'
  | 'tasks'
  | 'events'
  | 'tickets'
  | 'emails'
  | 'invoices'
  | 'pipeline'
  | 'progress'
  | 'activity'
  | 'work'
  | 'workChange';

/** A date `days` from today as `2026-12-16`, so the sample task list always has an overdue and a due-today task. */
function dayFromToday(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** A local time `days` from today as `2026-12-16T10:30`, so the sample meetings always start today. */
function atFromToday(days: number, time: string): string {
  return `${dayFromToday(days)}T${time}`;
}

/** A local time `minutes` before now, for the sample inbox and timeline. */
function minutesAgo(minutes: number): string {
  const date = new Date(Date.now() - minutes * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const TEAM = ['Daniel Smit', 'Sanne Bakker', 'Tom Visser', 'Lisa de Groot', 'Mark Jansen', 'Eva Smit', 'Noah Mulder', 'Julia de Vries'];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const EXAMPLES: Record<ExampleKey, ChatVisual> = {
  bar: {
    type: 'chart',
    kind: 'bar',
    title: 'Open tickets per status',
    description: 'Most open tickets are waiting on a customer reply.',
    labels: ['New', 'Open', 'Pending', 'On hold', 'Solved'],
    series: [{ name: 'Tickets', values: [14, 38, 52, 6, 120] }],
    caption: 'All helpdesk channels, today',
  },
  stackedBar: {
    type: 'chart',
    kind: 'bar',
    title: 'Deals won per quarter by region',
    labels: ['Q1', 'Q2', 'Q3', 'Q4'],
    series: [
      { name: 'Benelux', values: [42000, 51000, 47500, 63000] },
      { name: 'DACH', values: [21000, 26500, 31000, 29000] },
      { name: 'Nordics', values: [8000, 12500, 9000, 15500] },
    ],
    stacked: true,
    format: { style: 'currency', currency: 'EUR' },
    caption: '2026, closed won',
  },
  horizontalBar: {
    type: 'chart',
    kind: 'bar',
    horizontal: true,
    title: 'Tasks done per person this sprint',
    labels: ['Anna de Vries', 'Bram Jansen', 'Chloé Martin', 'Daan Bakker', 'Eva Visser'],
    series: [{ name: 'Tasks', values: [18, 12, 15, 9, 21] }],
  },
  line: {
    type: 'chart',
    kind: 'line',
    title: 'Website visitors vs sign-ups',
    labels: MONTHS,
    series: [
      { name: 'Visitors', values: [8200, 7900, 9100, 10400, 11800, 11200, 9800, 9400, 12600, 13900, 14200, 15800] },
      { name: 'Sign-ups', values: [310, 290, 355, 410, 468, 452, null, 380, 512, 570, 601, 655] },
    ],
    format: { style: 'compact' },
  },
  area: {
    type: 'chart',
    kind: 'area',
    stacked: true,
    title: 'Monthly recurring revenue by plan',
    labels: MONTHS.slice(0, 8),
    series: [
      { name: 'Starter', values: [3200, 3400, 3550, 3700, 3900, 4100, 4250, 4400] },
      { name: 'Business', values: [8100, 8600, 9300, 9900, 10600, 11200, 11900, 12800] },
      { name: 'Enterprise', values: [12000, 12000, 14500, 14500, 14500, 17000, 17000, 19500] },
    ],
    format: { style: 'currency', currency: 'EUR' },
  },
  pie: {
    type: 'chart',
    kind: 'pie',
    title: 'Where new leads come from',
    labels: ['Website', 'Referral', 'Events', 'LinkedIn', 'Cold outreach'],
    series: [{ name: 'Leads', values: [142, 61, 38, 27, 12] }],
  },
  donut: {
    type: 'chart',
    kind: 'donut',
    title: 'Time logged by project',
    labels: ['Website relaunch', 'Mobile app', 'Support', 'Internal', 'Sales demos', 'Training', 'Admin', 'Research', 'Hiring'],
    series: [{ name: 'Hours', values: [96, 72, 41, 28, 19, 12, 9, 6, 4] }],
    format: { style: 'number', decimals: 0 },
  },
  stats: {
    type: 'stats',
    title: 'This month so far',
    items: [
      { label: 'Revenue', value: 48210, format: { style: 'currency', currency: 'EUR' }, change: 12.5, changeLabel: 'vs last month' },
      { label: 'Open tickets', value: 23, change: -8, changeLabel: 'vs last month', positiveIsGood: false },
      { label: 'Win rate', value: 31.4, format: { style: 'percent' }, change: 2.1 },
      { label: 'Churn', value: 2.3, format: { style: 'percent' }, change: 0.4, positiveIsGood: false },
    ],
  },
  table: {
    type: 'table',
    title: 'Top open deals',
    columns: [
      { label: 'Deal' },
      { label: 'Company' },
      { label: 'Stage' },
      { label: 'Amount', format: { style: 'currency', currency: 'EUR' } },
      { label: 'Probability', format: { style: 'percent' } },
    ],
    rows: [
      ['Platform rollout', 'Acme BV', 'Negotiation', 84000, 70],
      ['Support renewal', 'Globex', 'Proposal', 26500, 50],
      ['Warehouse pilot', 'Initech', 'Qualified', 18000, 25],
      ['Webshop migration', 'Umbrella NV', 'Proposal', 42000, 40],
      ['Helpdesk seats', 'Hooli', 'Negotiation', 12600, 80],
      ['Accounting module', 'Stark & Co', 'Discovery', 9800, 10],
      ['Mail migration', 'Wayne BV', 'Qualified', 7400, 30],
      ['Data warehouse', 'Cyberdyne', 'Proposal', 61000, 35],
      ['Training package', 'Soylent', 'Negotiation', 5200, 85],
      ['API integration', 'Tyrell', 'Discovery', 15800, 15],
      ['Telephony', 'Wonka', 'Qualified', 11200, 20],
      ['Analytics add-on', 'Oscorp', 'Proposal', 8900, 45],
    ],
  },
  records: {
    type: 'records',
    title: 'Tickets waiting longest',
    items: [
      {
        entityType: 'ticket',
        id: 'tkt_example_1',
        label: 'Invoice PDF shows the wrong VAT number',
        subtitle: 'Acme BV · Anna de Vries',
        status: 'Pending',
        fields: [
          { label: 'Waiting', value: '3 days' },
          { label: 'Priority', value: 'High' },
        ],
      },
      {
        entityType: 'task',
        id: 'tsk_example_2',
        label: 'Call Globex about the renewal',
        subtitle: 'Sales · Bram Jansen',
        status: 'To do',
        fields: [{ label: 'Due', value: 'Tomorrow' }],
      },
      {
        entityType: 'opportunity',
        id: 'opp_example_3',
        label: 'Platform rollout',
        subtitle: 'Acme BV',
        status: 'Negotiation',
        fields: [{ label: 'Amount', value: '€ 84,000' }],
      },
    ],
  },
  // Companies and people are rows. In a chat the website, email and job title
  // come from the live lookup; the gallery looks nothing up, so the samples
  // carry them in the AI's own fields (`subtitle`, `status`), which stand in.
  companies: {
    type: 'records',
    title: 'Most in open deals',
    items: [
      { entityType: 'customer', id: 'cmp_example_1', label: 'Acme BV', subtitle: 'acme.nl', status: 'Customer' },
      { entityType: 'customer', id: 'cmp_example_2', label: 'Globex Logistics', subtitle: 'globex.com', status: 'Customer' },
      { entityType: 'customer', id: 'cmp_example_3', label: 'Initech', subtitle: 'initech.io', status: 'Prospect' },
      { entityType: 'customer', id: 'cmp_example_4', label: 'Umbrella Retail', subtitle: 'umbrella-retail.nl', status: 'Customer' },
    ],
  },
  people: {
    type: 'records',
    title: 'Who to talk to at Acme',
    items: [
      { entityType: 'contact', id: 'per_example_1', label: 'Sanne Bakker', subtitle: 'sanne@acme.nl', status: 'Head of Finance' },
      { entityType: 'contact', id: 'per_example_2', label: 'Tom Visser', subtitle: 'tom@acme.nl', status: 'CTO' },
      { entityType: 'contact', id: 'per_example_3', label: 'Lisa de Groot', subtitle: 'lisa@acme.nl', status: 'Procurement lead' },
    ],
  },
  tasks: {
    type: 'tasks',
    title: 'Do these first',
    items: [
      {
        id: 'tsk_example_1042',
        number: 1042,
        title: 'Send the Acme rollout quote',
        status: 'todo',
        priority: 'urgent',
        dueDate: dayFromToday(-1),
        project: 'Sales pipeline',
      },
      {
        id: 'tsk_example_1038',
        number: 1038,
        title: 'Fix the VAT number on the invoice PDF',
        status: 'in_progress',
        priority: 'high',
        dueDate: dayFromToday(0),
        project: 'WeldBooks',
      },
      {
        id: 'tsk_example_1051',
        number: 1051,
        title: 'Prepare the Initech demo',
        status: 'todo',
        priority: 'high',
        dueDate: dayFromToday(0),
        project: 'Sales pipeline',
      },
      {
        id: 'tsk_example_1029',
        number: 1029,
        title: 'Review the Q4 budget',
        status: 'review',
        priority: 'medium',
        dueDate: dayFromToday(2),
        project: 'Finance',
      },
      {
        id: 'tsk_example_1060',
        number: 1060,
        title: 'Update the onboarding docs',
        status: 'todo',
        priority: 'low',
        dueDate: dayFromToday(5),
        project: 'Support',
      },
    ],
  },
  events: {
    type: 'events',
    title: 'Coming up',
    items: [
      {
        id: 'evt_example_1',
        title: 'Weekly sync',
        start: atFromToday(0, '10:30'),
        end: atFromToday(0, '11:00'),
        location: 'WeldMeet',
        joinUrl: 'https://meet.example.com/weekly-sync',
        attendees: TEAM.slice(0, 5),
        color: '#3b82f6',
      },
      {
        id: 'evt_example_2',
        title: 'Demo with Acme BV',
        start: atFromToday(0, '14:00'),
        end: atFromToday(0, '15:00'),
        location: 'WeldMeet',
        joinUrl: 'https://meet.example.com/acme-demo',
        attendees: ['Sanne Bakker', 'Tom Visser'],
        color: '#10b981',
      },
      {
        id: 'evt_example_3',
        title: 'Team offsite',
        start: dayFromToday(1),
        allDay: true,
        location: 'Utrecht',
        attendees: TEAM,
        color: '#8b5cf6',
      },
      {
        id: 'evt_example_4',
        title: '1:1 with Lisa',
        start: atFromToday(4, '09:30'),
        end: atFromToday(4, '10:00'),
        location: 'Office Amsterdam',
        attendees: ['Lisa de Groot'],
        color: '#f59e0b',
      },
      {
        id: 'evt_example_5',
        title: 'Quarterly review',
        start: atFromToday(4, '11:00'),
        end: atFromToday(4, '12:00'),
        location: 'Board room',
        attendees: TEAM,
        color: '#3b82f6',
      },
    ],
  },
  tickets: {
    type: 'tickets',
    title: 'Handle these first',
    items: [
      {
        id: 'cnv_example_812',
        number: 812,
        subject: 'Invoice PDF shows the wrong VAT number',
        status: 'open',
        priority: 'urgent',
        customer: 'Acme BV',
        updatedAt: minutesAgo(35),
      },
      {
        id: 'cnv_example_809',
        number: 809,
        subject: 'Cannot add a second warehouse',
        status: 'open',
        priority: 'high',
        customer: 'Globex Logistics',
        updatedAt: minutesAgo(180),
      },
      {
        id: 'cnv_example_801',
        number: 801,
        subject: 'Question about the annual plan',
        status: 'pending',
        priority: 'medium',
        customer: 'Initech',
        updatedAt: minutesAgo(60 * 26),
      },
      {
        id: 'cnv_example_795',
        number: 795,
        subject: 'Export to Exact fails at night',
        status: 'pending',
        priority: 'low',
        customer: 'Umbrella Retail',
        updatedAt: minutesAgo(60 * 24 * 3),
      },
    ],
  },
  emails: {
    type: 'emails',
    title: 'Needs a reply',
    items: [
      {
        id: 'msg_example_1',
        from: 'Sanne Bakker',
        subject: 'Re: Rollout quote',
        snippet: 'Thanks, this looks good. Can you split the licences per site?',
        receivedAt: minutesAgo(25),
        unread: true,
      },
      {
        id: 'msg_example_2',
        from: 'Tom Visser',
        subject: 'Planning the go-live',
        snippet: 'Would the week of the 12th work for your team?',
        receivedAt: minutesAgo(140),
        unread: true,
      },
      {
        id: 'msg_example_3',
        from: 'Globex Logistics',
        subject: 'Second warehouse',
        snippet: 'We still cannot add the Rotterdam warehouse, see the screenshot.',
        receivedAt: minutesAgo(60 * 27),
      },
      {
        id: 'msg_example_4',
        from: 'Lisa de Groot',
        subject: 'Budget for Q1',
        snippet: 'Here is the first draft, let me know what you think.',
        receivedAt: minutesAgo(60 * 24 * 3),
      },
    ],
  },
  invoices: {
    type: 'invoices',
    title: 'Open invoices',
    items: [
      {
        id: 'inv_example_14',
        number: 'INV-2026-014',
        customer: 'Acme BV',
        amount: 12500,
        currency: 'EUR',
        dueDate: dayFromToday(-12),
        status: 'overdue',
      },
      {
        id: 'inv_example_18',
        number: 'INV-2026-018',
        customer: 'Globex Logistics',
        amount: 4320.5,
        currency: 'EUR',
        dueDate: dayFromToday(-2),
        status: 'overdue',
      },
      {
        id: 'inv_example_21',
        number: 'INV-2026-021',
        customer: 'Initech',
        amount: 8900,
        currency: 'EUR',
        dueDate: dayFromToday(9),
        status: 'sent',
      },
      {
        id: 'inv_example_22',
        number: 'INV-2026-022',
        customer: 'Umbrella Retail',
        amount: 2150,
        currency: 'EUR',
        dueDate: dayFromToday(14),
        status: 'draft',
      },
    ],
  },
  pipeline: {
    type: 'pipeline',
    title: 'Your pipeline',
    currency: 'EUR',
    stages: [
      { name: 'Lead', count: 24, amount: 186000 },
      { name: 'Qualified', count: 14, amount: 142000 },
      { name: 'Proposal', count: 6, amount: 84000 },
      { name: 'Negotiation', count: 3, amount: 51000 },
      { name: 'Won', count: 5, amount: 38500 },
    ],
  },
  progress: {
    type: 'progress',
    title: 'Project progress',
    items: [
      { label: 'Website relaunch', done: 31, total: 40, detail: 'Due Friday' },
      { label: 'WeldBooks migration', done: 12, total: 30, detail: '3 overdue' },
      { label: 'Onboarding docs', done: 9, total: 9, detail: 'Done' },
      { label: 'Q1 campaign', done: 2, total: 18, detail: 'Starts in January' },
    ],
  },
  activity: {
    type: 'activity',
    title: 'Acme this month',
    items: [
      { kind: 'email', title: 'Sanne replied to the rollout quote', at: minutesAgo(25), by: 'Sanne Bakker', detail: 'Wants the licences split per site.' },
      { kind: 'deal', title: 'Rollout deal moved to Negotiation', at: minutesAgo(60 * 5), by: 'Daniel Smit' },
      { kind: 'call', title: 'Call with Tom about the go-live', at: minutesAgo(60 * 26), by: 'Daniel Smit', detail: '20 minutes. Go-live in the week of the 12th.' },
      { kind: 'ticket', title: 'Ticket #812 opened: wrong VAT number', at: minutesAgo(60 * 50), by: 'Sanne Bakker' },
      { kind: 'meeting', title: 'Demo for the finance team', at: minutesAgo(60 * 24 * 6), by: 'Daniel Smit', detail: 'Six people, good questions about exports.' },
      { kind: 'note', title: 'Budget is approved for Q1', at: minutesAgo(60 * 24 * 12), by: 'Tom Visser' },
    ],
  },
  work: {
    type: 'work',
    kind: 'sheet',
    id: 'sht_example',
    title: 'Tickets per customer Q4',
    size: 9,
    finding: 'Two customers wait longer than our 4-hour target',
    points: [
      { label: 'Jansen & Zonen waits 6.4 hours for a first reply', range: 'D3' },
      { label: 'Bouwmaterialen Rotterdam waits 7.9 hours', range: 'D5' },
    ],
    next: [{ label: 'Find out why', prompt: 'Find out why these two wait so long.' }],
    preview: [
      ['Customer', 'Open', 'Solved', 'First reply (h)'],
      ['Verhoeven Veiligheid', 3, 21, 2.1],
      ['Jansen & Zonen', 7, 18, 6.4],
      ['Kelders Papier', 1, 9, 1.8],
      ['Bouwmaterialen Rotterdam', 6, 30, 7.9],
    ],
  },
  workChange: {
    type: 'work-change',
    changeId: 'chg_example',
    kind: 'sheet',
    id: 'sht_example',
    title: 'Tickets per customer Q4',
    range: 'E1:E2',
    before: [[null], [null]],
    after: [['Over 4 hours'], ['Yes']],
  },
};

export const EXAMPLE_ORDER: ExampleKey[] = [
  'bar',
  'stackedBar',
  'horizontalBar',
  'line',
  'area',
  'pie',
  'donut',
  'stats',
  'table',
  'records',
  'companies',
  'people',
  'tasks',
  'events',
  'tickets',
  'emails',
  'invoices',
  'pipeline',
  'progress',
  'activity',
  'work',
  'workChange',
];
