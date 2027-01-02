// The help site's sidebar: groups of what the apps are for (sales, support,
// communication, work, finance, web, automation), each with one section per
// app, then the workspace (Settings and Self-hosting). A section's Overview is
// the section's own link; its other pages open under it. Every page under
// src/content must be listed here (tests/content.test.ts).

export type NavLink = { title: string; href: string }
/** `app` names the app's logo, public/images/apps/<app>.svg. */
export type NavSection = { title: string; app?: string; links: Array<NavLink> }
export type NavGroupIcon =
  | 'start'
  | 'sales'
  | 'support'
  | 'communication'
  | 'work'
  | 'finance'
  | 'web'
  | 'automation'
  | 'workspace'
export type NavGroup = { title: string; icon: NavGroupIcon; sections: Array<NavSection> }

export const groups: Array<NavGroup> = [
  {
    title: 'Get started',
    icon: 'start',
    sections: [
      {
        title: 'Getting started',
        links: [
          { title: 'Overview', href: '/getting-started' },
          { title: 'Find your way around', href: '/getting-started/workspace-layout' },
          { title: 'Install apps', href: '/getting-started/install-apps' },
          { title: 'Your profile and preferences', href: '/getting-started/your-profile' },
          { title: 'The desktop app', href: '/getting-started/desktop-app' },
          { title: 'Build a WeldSuite app', href: '/getting-started/build-a-weld-app' },
        ],
      },
    ],
  },
  {
    title: 'Sales and marketing',
    icon: 'sales',
    sections: [
      {
        title: 'WeldCRM',
        app: 'weldcrm',
        links: [
          { title: 'Overview', href: '/weldcrm' },
          { title: 'Inbox', href: '/weldcrm/inbox' },
          { title: 'Companies and people', href: '/weldcrm/manage-contacts' },
          { title: 'Record pages', href: '/weldcrm/record-pages' },
          { title: 'Lists, filters and views', href: '/weldcrm/lists-and-views' },
          { title: 'Pipelines and deals', href: '/weldcrm/sales-pipeline' },
          { title: 'Tasks and notes', href: '/weldcrm/tasks-and-notes' },
          { title: 'Sequences', href: '/weldcrm/sequences' },
          { title: 'Analytics', href: '/weldcrm/analytics' },
          { title: 'WeldCRM settings', href: '/weldcrm/settings' },
        ],
      },
      {
        title: 'WeldData',
        app: 'welddata',
        links: [
          { title: 'Overview', href: '/welddata' },
          { title: 'Find and save leads', href: '/welddata/find-leads' },
          { title: 'Lists, enrichment and CRM', href: '/welddata/lists-and-enrichment' },
          { title: 'Analytics', href: '/welddata/analytics' },
        ],
      },
      {
        title: 'WeldReach',
        app: 'weldreach',
        links: [
          { title: 'Overview', href: '/weldreach' },
          { title: 'Mailboxes and warmup', href: '/weldreach/mailboxes-and-warmup' },
          { title: 'Prospects', href: '/weldreach/prospects' },
          { title: 'Campaigns', href: '/weldreach/campaigns' },
          { title: 'Inbox and replies', href: '/weldreach/inbox' },
          { title: 'Analytics', href: '/weldreach/analytics' },
          { title: 'WeldReach settings', href: '/weldreach/settings' },
        ],
      },
      {
        title: 'WeldBound',
        app: 'weldbound',
        links: [
          { title: 'Overview', href: '/weldbound' },
          { title: 'Set up WeldBound', href: '/weldbound/get-started' },
          { title: 'Contacts and consent', href: '/weldbound/contacts-and-consent' },
          { title: 'Import contacts', href: '/weldbound/import-contacts' },
          { title: 'Templates and the editor', href: '/weldbound/templates-and-editor' },
          { title: 'Send a campaign', href: '/weldbound/campaigns' },
          { title: 'Campaign reports', href: '/weldbound/campaign-reports' },
          { title: 'Signup forms and preferences', href: '/weldbound/signup-forms' },
        ],
      },
      {
        title: 'WeldSocial',
        app: 'social',
        links: [
          { title: 'Overview', href: '/social' },
          { title: 'Plan posts', href: '/social/posts' },
          { title: 'Approvals and campaigns', href: '/social/approvals-and-campaigns' },
          { title: 'Accounts and settings', href: '/social/accounts-and-settings' },
        ],
      },
      {
        title: 'WeldAds',
        app: 'weldads',
        links: [
          { title: 'Overview', href: '/weldads' },
          { title: 'Analytics', href: '/weldads/analytics' },
        ],
      },
    ],
  },
  {
    title: 'Support',
    icon: 'support',
    sections: [
      {
        title: 'WeldDesk',
        app: 'welddesk',
        links: [
          { title: 'Overview', href: '/welddesk' },
          { title: 'Handle conversations', href: '/welddesk/handle-tickets' },
          { title: 'Tickets and ticket types', href: '/welddesk/tickets' },
          { title: 'Teams, routing and assignment', href: '/welddesk/routing-and-assignment' },
          { title: 'SLA policies', href: '/welddesk/sla-policies' },
          { title: 'Problems', href: '/welddesk/problems' },
          { title: 'Service requests and approvals', href: '/welddesk/service-requests' },
          { title: 'Knowledge base', href: '/welddesk/knowledge-base' },
          { title: 'Chat widget', href: '/welddesk/chat-widget' },
          { title: 'Email channel', href: '/welddesk/email-channel' },
          { title: 'Phone channel', href: '/welddesk/phone-channel' },
          { title: 'Reports', href: '/welddesk/analytics' },
        ],
      },
    ],
  },
  {
    title: 'Communication',
    icon: 'communication',
    sections: [
      {
        title: 'WeldMail',
        app: 'weldmail',
        links: [
          { title: 'Overview', href: '/weldmail' },
          { title: 'Add an email address', href: '/weldmail/connect-account' },
          { title: 'Send and reply to email', href: '/weldmail/send-email' },
          { title: 'Organize your mail', href: '/weldmail/organize-mail' },
          { title: 'Signatures', href: '/weldmail/signatures' },
          { title: 'Email templates', href: '/weldmail/templates' },
          { title: 'Shared mailboxes and groups', href: '/weldmail/shared-mailboxes' },
          { title: 'Use your own domain', href: '/weldmail/custom-domain' },
          { title: 'WeldMail AI', href: '/weldmail/ai' },
          { title: 'Sending limits', href: '/weldmail/sending-limits' },
          { title: 'Analytics', href: '/weldmail/analytics' },
        ],
      },
      {
        title: 'WeldChat',
        app: 'weldchat',
        links: [
          { title: 'Overview', href: '/weldchat' },
          { title: 'Channels and messages', href: '/weldchat/channels-and-messages' },
          { title: 'Write and manage messages', href: '/weldchat/messages-and-threads' },
          { title: 'Organise your conversations', href: '/weldchat/organize-your-sidebar' },
          { title: 'Calls and voice clips', href: '/weldchat/calls-and-clips' },
          { title: 'Channel settings', href: '/weldchat/channel-settings' },
          { title: 'Analytics', href: '/weldchat/analytics' },
        ],
      },
      {
        title: 'WeldMeet',
        app: 'weldmeet',
        links: [
          { title: 'Overview', href: '/weldmeet' },
          { title: 'In a meeting', href: '/weldmeet/in-a-meeting' },
          { title: 'Host controls', href: '/weldmeet/host-controls' },
          { title: 'Analytics', href: '/weldmeet/analytics' },
        ],
      },
      {
        title: 'WeldCall',
        app: 'weldcall',
        links: [
          { title: 'Overview', href: '/weldcall' },
          { title: 'Phone numbers', href: '/weldcall/phone-numbers' },
          { title: 'Make calls', href: '/weldcall/make-calls' },
          { title: 'Call history', href: '/weldcall/call-history' },
          { title: 'Analytics', href: '/weldcall/analytics' },
        ],
      },
      {
        title: 'WeldCalendar',
        app: 'weldcalendar',
        links: [
          { title: 'Overview', href: '/weldcalendar' },
          { title: 'Create and edit events', href: '/weldcalendar/create-events' },
          { title: 'Calendars and sharing', href: '/weldcalendar/calendars-and-sharing' },
          { title: 'Tasks in your calendar', href: '/weldcalendar/tasks-in-your-calendar' },
          { title: 'Booking pages', href: '/weldcalendar/booking-pages' },
          { title: 'Analytics', href: '/weldcalendar/analytics' },
        ],
      },
    ],
  },
  {
    title: 'Work',
    icon: 'work',
    sections: [
      {
        title: 'WeldFlow',
        app: 'weldflow',
        links: [
          { title: 'Overview', href: '/weldflow' },
          { title: 'Manage your tasks', href: '/weldflow/my-tasks' },
          { title: 'Create a project', href: '/weldflow/create-project' },
          { title: 'Tasks and subtasks', href: '/weldflow/tasks' },
          { title: 'Pipeline and workload', href: '/weldflow/pipeline-and-workload' },
          { title: 'Gantt, dependencies and phases', href: '/weldflow/gantt' },
          { title: 'Sprints, backlog and epics', href: '/weldflow/agile' },
          { title: 'Documents and files', href: '/weldflow/documents-and-files' },
          { title: 'Goals, scope and business value', href: '/weldflow/scope-and-goals' },
          { title: 'RAID log', href: '/weldflow/raid-log' },
          { title: 'Governance', href: '/weldflow/governance' },
          { title: 'Track time', href: '/weldflow/time-tracking' },
          { title: 'Project finance', href: '/weldflow/finance' },
          { title: 'My reviews', href: '/weldflow/approvals' },
          { title: 'Portfolio and reports', href: '/weldflow/portfolio' },
          { title: 'Close a project', href: '/weldflow/close-a-project' },
          { title: 'WeldFlow settings', href: '/weldflow/settings' },
        ],
      },
      {
        title: 'WeldDocs',
        app: 'welddocs',
        links: [
          { title: 'Overview', href: '/welddocs' },
          { title: 'Write and format', href: '/welddocs/write-and-format' },
          { title: 'Share and collaborate', href: '/welddocs/share-and-collaborate' },
          { title: 'Import and export', href: '/welddocs/import-and-export' },
        ],
      },
      {
        title: 'WeldSheets',
        app: 'weldsheets',
        links: [
          { title: 'Overview', href: '/weldsheets' },
          { title: 'Cells and formulas', href: '/weldsheets/cells-and-formulas' },
          { title: 'Sort, filter and analyse', href: '/weldsheets/analyze-data' },
          { title: 'Share and collaborate', href: '/weldsheets/share-and-collaborate' },
        ],
      },
      {
        title: 'WeldBoard',
        app: 'weldboard',
        links: [
          { title: 'Overview', href: '/weldboard' },
          { title: 'Draw on a board', href: '/weldboard/draw-on-a-board' },
          { title: 'Collaborate and present', href: '/weldboard/collaborate-and-present' },
        ],
      },
      {
        title: 'WeldSlides',
        app: 'weldslides',
        links: [
          { title: 'Overview', href: '/weldslides' },
          { title: 'Create a presentation', href: '/weldslides/create-a-presentation' },
          { title: 'Edit slides', href: '/weldslides/edit-slides' },
          { title: 'Animate', href: '/weldslides/animate' },
          { title: 'Present', href: '/weldslides/present' },
          { title: 'Audience polls', href: '/weldslides/audience-polls' },
          { title: 'Share and publish', href: '/weldslides/share-and-publish' },
          { title: 'Import and export', href: '/weldslides/import-and-export' },
          { title: 'AI and agents', href: '/weldslides/ai-and-agents' },
          { title: 'Settings', href: '/weldslides/settings' },
        ],
      },
      {
        title: 'WeldForms',
        app: 'weldforms',
        links: [
          { title: 'Overview', href: '/weldforms' },
          { title: 'Create a form', href: '/weldforms/create-a-form' },
          { title: 'Logic and quizzes', href: '/weldforms/logic-and-quizzes' },
          { title: 'Design and themes', href: '/weldforms/design-and-themes' },
          { title: 'Share a form', href: '/weldforms/share-a-form' },
          { title: 'Who can respond', href: '/weldforms/respondents' },
          { title: 'Read the results', href: '/weldforms/results' },
          { title: 'Integrations', href: '/weldforms/integrations' },
          { title: 'Limits and quota', href: '/weldforms/limits-and-quota' },
          { title: 'Privacy and safety', href: '/weldforms/privacy-and-safety' },
          { title: 'Analytics', href: '/weldforms/analytics' },
        ],
      },
      {
        title: 'WeldSign',
        app: 'weldsign',
        links: [
          { title: 'Overview', href: '/weldsign' },
          { title: 'Send a document for signature', href: '/weldsign/send-for-signature' },
          { title: 'What signers see', href: '/weldsign/what-signers-see' },
          { title: 'Track requests', href: '/weldsign/track-requests' },
          { title: 'Templates', href: '/weldsign/templates' },
          { title: 'Analytics', href: '/weldsign/analytics' },
        ],
      },
      {
        title: 'WeldKnow',
        app: 'weldknow',
        links: [
          { title: 'Overview', href: '/weldknow' },
          { title: 'Today and questions', href: '/weldknow/today' },
          { title: 'Write and organize pages', href: '/weldknow/write-pages' },
          { title: "Use WeldKnow as Claude's brain", href: '/weldknow/claude' },
          { title: 'Teamspaces and members', href: '/weldknow/teamspaces' },
          { title: 'Analytics', href: '/weldknow/analytics' },
        ],
      },
      {
        title: 'WeldDrive',
        app: 'welddrive',
        links: [
          { title: 'Overview', href: '/welddrive' },
          { title: 'Upload and organize files', href: '/welddrive/manage-files' },
          { title: 'Share files', href: '/welddrive/share-files' },
        ],
      },
    ],
  },
  {
    title: 'Finance and operations',
    icon: 'finance',
    sections: [
      {
        title: 'WeldBooks',
        app: 'weldbooks',
        links: [
          { title: 'Overview', href: '/weldbooks' },
          { title: 'Set up WeldBooks', href: '/weldbooks/get-started' },
          { title: 'Today and questions', href: '/weldbooks/today' },
          { title: 'Overview and To process', href: '/weldbooks/to-process' },
          { title: 'Invoices and credit notes', href: '/weldbooks/invoices' },
          { title: 'Get paid online and send reminders', href: '/weldbooks/get-paid' },
          { title: 'Quotes, recurring invoices and time', href: '/weldbooks/quotes-and-recurring' },
          { title: 'Contacts', href: '/weldbooks/contacts' },
          { title: 'Purchases', href: '/weldbooks/purchases' },
          { title: 'Bank accounts and transactions', href: '/weldbooks/banking' },
          { title: 'Ledger and closing', href: '/weldbooks/ledger' },
          { title: 'Reports', href: '/weldbooks/financial-reports' },
          { title: 'Work with your accountant', href: '/weldbooks/accountant' },
          { title: 'Dutch VAT and annual reports', href: '/weldbooks/netherlands' },
          { title: 'Belgian VAT', href: '/weldbooks/belgium' },
          { title: 'German VAT', href: '/weldbooks/germany' },
          { title: 'French VAT', href: '/weldbooks/france' },
          { title: 'India and Brazil', href: '/weldbooks/india-and-brazil' },
        ],
      },
      {
        title: 'WeldBooks US',
        app: 'weldbooks',
        links: [
          { title: 'US businesses overview', href: '/weldbooks/us' },
          { title: 'Set up a US company', href: '/weldbooks/us/setup' },
          { title: 'Sales tax', href: '/weldbooks/us/sales-tax' },
          { title: 'Exemption certificates', href: '/weldbooks/us/exemption-certificates' },
          { title: 'Sales tax returns', href: '/weldbooks/us/sales-tax-returns' },
          { title: '1099s', href: '/weldbooks/us/1099' },
          { title: 'Bank feeds and reconciliation', href: '/weldbooks/us/bank-feeds' },
          { title: 'Checks and ACH payments', href: '/weldbooks/us/checks-and-ach' },
          { title: 'Fixed assets', href: '/weldbooks/us/fixed-assets' },
          { title: 'Payroll import', href: '/weldbooks/us/payroll-import' },
          { title: 'Reports and tax calendar', href: '/weldbooks/us/reports' },
        ],
      },
      {
        title: 'WeldHR',
        app: 'weldhr',
        links: [
          { title: 'Overview', href: '/weldhr' },
          { title: 'Employees and departments', href: '/weldhr/employees' },
          { title: 'Announcements', href: '/weldhr/announcements' },
          { title: 'Attendance and shifts', href: '/weldhr/attendance' },
          { title: 'Leave and sick reports', href: '/weldhr/leave-and-absence' },
          { title: 'Expense declarations', href: '/weldhr/expenses' },
          { title: 'Analytics', href: '/weldhr/analytics' },
          { title: 'My HR', href: '/weldhr/my-hr' },
          { title: 'Set up and run payroll', href: '/weldhr/payroll' },
          { title: 'Dutch payroll', href: '/weldhr/payroll-nl' },
          { title: 'US payroll', href: '/weldhr/payroll-us' },
        ],
      },
      {
        title: 'WeldCommerce',
        app: 'weldcommerce',
        links: [
          { title: 'Overview', href: '/weldcommerce' },
          { title: 'Today and questions', href: '/weldcommerce/today' },
          { title: 'Products and categories', href: '/weldcommerce/products-and-categories' },
          { title: 'Orders and payments', href: '/weldcommerce/orders-and-payments' },
          { title: 'Online store', href: '/weldcommerce/online-store' },
          { title: 'Analytics', href: '/weldcommerce/analytics' },
        ],
      },
      {
        title: 'WeldStash',
        app: 'weldstash',
        links: [
          { title: 'Overview', href: '/weldstash' },
          { title: 'Today and questions', href: '/weldstash/today' },
          { title: 'Products, suppliers and warehouses', href: '/weldstash/products' },
          { title: 'Stock levels and counting', href: '/weldstash/stock' },
          { title: 'Purchase orders and receiving', href: '/weldstash/purchase-orders' },
          { title: 'Buying and replenishment', href: '/weldstash/replenishment' },
          { title: 'Picking, packing and shipping', href: '/weldstash/pick-lists-and-shipping' },
          { title: 'Analytics', href: '/weldstash/analytics' },
        ],
      },
    ],
  },
  {
    title: 'Web and development',
    icon: 'web',
    sections: [
      {
        title: 'WeldHost',
        app: 'weldhost',
        links: [
          { title: 'Overview', href: '/weldhost' },
          { title: 'Connect external domain', href: '/weldhost/connect-external-domain' },
          { title: 'Add DNS records', href: '/weldhost/manage-dns-records' },
          { title: 'Forward a domain', href: '/weldhost/forward-domain' },
          { title: 'Register a domain', href: '/weldhost/register-domain' },
        ],
      },
      {
        title: 'WeldPanel',
        app: 'weldpanel',
        links: [
          { title: 'Overview', href: '/weldpanel' },
          { title: 'Set up a project', href: '/weldpanel/get-started' },
          { title: 'Consent and cookieless counting', href: '/weldpanel/consent' },
          { title: 'Track events and identify users', href: '/weldpanel/track-events' },
          { title: 'Traffic overview and live view', href: '/weldpanel/overview-and-live' },
          { title: 'Insights, funnels, retention and flows', href: '/weldpanel/analyse' },
          { title: 'Reports, dashboards and cohorts', href: '/weldpanel/reports-and-dashboards' },
          { title: 'Events', href: '/weldpanel/events' },
          { title: 'Bots', href: '/weldpanel/bots' },
          { title: 'Users and profiles', href: '/weldpanel/users' },
          { title: 'Session recordings', href: '/weldpanel/recordings' },
          { title: 'Heatmaps', href: '/weldpanel/heatmaps' },
          { title: 'Frustration signals', href: '/weldpanel/frustration-signals' },
          { title: 'Server-side tracking and import', href: '/weldpanel/server-side' },
          { title: 'Usage and billing', href: '/weldpanel/usage-and-billing' },
          { title: 'Privacy and data storage', href: '/weldpanel/privacy' },
        ],
      },
      {
        title: 'WeldMerge',
        app: 'weldmerge',
        links: [
          { title: 'Overview', href: '/weldmerge' },
          { title: 'Connect Git providers', href: '/weldmerge/connect-git-providers' },
          { title: 'Pull requests and reviews', href: '/weldmerge/pull-requests' },
          { title: 'Issues and cycles', href: '/weldmerge/issues' },
          { title: 'Releases', href: '/weldmerge/releases' },
          { title: 'Security scanning', href: '/weldmerge/security' },
          { title: 'Analytics', href: '/weldmerge/analytics' },
        ],
      },
      {
        title: 'WeldPass',
        app: 'weldpass',
        links: [
          { title: 'Overview', href: '/weldpass' },
          { title: 'Store and use passwords', href: '/weldpass/passwords' },
          { title: 'Share passwords with vaults', href: '/weldpass/vaults' },
          { title: 'Password health', href: '/weldpass/password-health' },
          { title: 'Browser extension', href: '/weldpass/browser-extension' },
          { title: 'App secrets', href: '/weldpass/projects' },
          { title: 'WeldPass settings', href: '/weldpass/settings' },
        ],
      },
    ],
  },
  {
    title: 'Automation and AI',
    icon: 'automation',
    sections: [
      {
        title: 'WeldConnect',
        app: 'weldconnect',
        links: [
          { title: 'Overview', href: '/weldconnect' },
          { title: 'Create a workflow', href: '/weldconnect/create-workflow' },
          { title: 'Triggers', href: '/weldconnect/triggers' },
          { title: 'Logic steps', href: '/weldconnect/logic-steps' },
          { title: 'WeldSuite steps', href: '/weldconnect/weldsuite-steps' },
          { title: 'AI steps', href: '/weldconnect/ai-steps' },
          { title: 'App steps: Slack, Google and GitHub', href: '/weldconnect/connect-apps' },
          { title: 'Runs and history', href: '/weldconnect/runs-and-history' },
        ],
      },
      {
        title: 'WeldAgent',
        app: 'weldagent',
        links: [
          { title: 'Overview', href: '/weldagent' },
          { title: 'Chat with WeldAgent', href: '/weldagent/chat-with-weldagent' },
          { title: 'See what an agent made', href: '/weldagent/see-what-an-agent-made' },
          { title: 'Create an agent', href: '/weldagent/create-an-agent' },
          { title: 'Connect Claude Code', href: '/weldagent/connect-claude-code' },
          { title: 'Access and team', href: '/weldagent/access-and-team' },
          { title: 'Routines and events', href: '/weldagent/routines' },
        ],
      },
      {
        title: 'WeldApps',
        app: 'weldapps',
        links: [
          { title: 'Overview', href: '/weldapps' },
          { title: 'Install and manage apps', href: '/weldapps/install-apps' },
        ],
      },
      {
        title: 'WeldObjects',
        links: [
          { title: 'Overview', href: '/weldobjects' },
          { title: 'Create a custom object', href: '/weldobjects/create-an-object' },
          { title: 'Work with records', href: '/weldobjects/records' },
        ],
      },
      {
        title: 'WeldInsights',
        app: 'weldinsights',
        links: [{ title: 'WeldInsights', href: '/weldinsights' }],
      },
    ],
  },
  {
    title: 'Workspace',
    icon: 'workspace',
    sections: [
      {
        title: 'Settings',
        links: [
          { title: 'Overview', href: '/settings' },
          { title: 'Team and permissions', href: '/settings/team-and-permissions' },
          { title: 'Workspace details and branding', href: '/settings/workspace-details' },
          { title: 'Plans, billing and credits', href: '/settings/billing-and-credits' },
          { title: 'AI and services outside the EU', href: '/settings/ai' },
          { title: 'Where your data is stored', href: '/settings/data-location' },
          { title: 'Export all your workspace data', href: '/settings/data-export' },
          { title: 'Single sign-on', href: '/settings/single-sign-on' },
          { title: 'Legal entities', href: '/settings/legal-entities' },
          { title: 'Custom fields and object templates', href: '/settings/custom-fields' },
          { title: 'Integrations', href: '/settings/integrations' },
          { title: 'API keys', href: '/settings/api-keys' },
          { title: 'Webhooks', href: '/settings/webhooks' },
          { title: 'Activity log', href: '/settings/activity-log' },
          { title: 'Connect an AI assistant (MCP)', href: '/settings/mcp-server' },
          { title: 'Delete your account', href: '/settings/delete-account' },
        ],
      },
      {
        title: 'Self-hosting',
        links: [
          { title: 'Your own identity provider', href: '/self-hosting/own-identity-provider' },
          { title: 'Keycloak', href: '/self-hosting/keycloak' },
          { title: 'Microsoft Entra ID', href: '/self-hosting/entra-id' },
          { title: 'Authentik', href: '/self-hosting/authentik' },
        ],
      },
    ],
  },
]

/** Every section, the home page first: the order pages are listed in. */
export const navigation: Array<NavSection> = [
  { title: 'Help', links: [{ title: 'Home', href: '/' }] },
  ...groups.flatMap((group) => group.sections),
]

/** A section's own page: its Overview, if it has one. */
export function sectionHref(section: NavSection): string | undefined {
  return section.links.find((link) => link.title === 'Overview')?.href
}

/** The logo of the app a page introduces: on the app's first page, not on its guides. */
export function appLogo(pathname: string): string | undefined {
  const section = locate(pathname)?.section
  if (!section?.app || section.links[0]?.href !== pathname) return undefined
  return `/images/apps/${section.app}.svg`
}

/** A section's pages other than its Overview. */
export function sectionPages(section: NavSection): Array<NavLink> {
  const href = sectionHref(section)
  return section.links.filter((link) => link.href !== href)
}

/** Where a page is: its group, its section and its link (null for the home page). */
export function locate(pathname: string) {
  for (const group of groups) {
    for (const section of group.sections) {
      const link = section.links.find((link) => link.href === pathname)
      if (link) {
        return { group, section, link, isOverview: link.href === sectionHref(section) }
      }
    }
  }
  return null
}
