import { WELDBOOKS_NAV_LINKS } from '@/lib/weldbooks-resource-configs'

export interface NavGroup {
  title: string
  links: Array<{
    title: string
    href: string
  }>
}

// The side navigation, in reading order (the footer's previous and next
// links follow it). Every page under src/content is in it once
// (tests/content.test.ts).
export const navigation: Array<NavGroup> = [
  {
    title: 'Guides',
    links: [
      { title: 'Introduction', href: '/' },
      { title: 'Quickstart', href: '/quickstart' },
      { title: 'Authentication', href: '/authentication' },
      { title: 'Pagination', href: '/pagination' },
      { title: 'Errors', href: '/errors' },
      { title: 'Versioning', href: '/versioning' },
      { title: 'Changelog', href: '/changelog' },
    ],
  },
  {
    title: 'WeldCRM',
    links: [
      { title: 'Companies', href: '/companies' },
      { title: 'People', href: '/people' },
      { title: 'Leads', href: '/leads' },
      { title: 'Opportunities', href: '/opportunities' },
      { title: 'Activities', href: '/activities' },
      { title: 'Quotes', href: '/quotes' },
      { title: 'Pipelines', href: '/pipelines' },
      { title: 'Pipeline Stages', href: '/pipeline-stages' },
    ],
  },
  {
    title: 'WeldDesk',
    links: [
      { title: 'Conversations', href: '/conversations' },
      { title: 'Tickets (deprecated)', href: '/tickets' },
      { title: 'Articles', href: '/articles' },
    ],
  },
  {
    title: 'WeldFlow',
    links: [
      { title: 'Projects', href: '/projects' },
      { title: 'Tasks', href: '/tasks' },
      { title: 'Time Entries', href: '/time-entries' },
      { title: 'Sprints', href: '/sprints' },
      { title: 'Milestones', href: '/milestones' },
      { title: 'Goals', href: '/goals' },
      { title: 'Project Members', href: '/project-members' },
      { title: 'Project Files', href: '/project-files' },
      { title: 'Project Documents', href: '/project-documents' },
      { title: 'Project Messages', href: '/project-messages' },
      { title: 'Project Sheets', href: '/project-sheets' },
      { title: 'Project Labels', href: '/project-labels' },
      { title: 'Task Comments', href: '/task-comments' },
      { title: 'Task Tags', href: '/task-tags' },
      { title: 'Whiteboards (legacy)', href: '/whiteboards' },
    ],
  },
  {
    title: 'WeldKnow',
    links: [
      { title: 'Knowledge Spaces', href: '/knowledge-spaces' },
      { title: 'Knowledge Pages', href: '/knowledge-pages' },
    ],
  },
  {
    title: 'WeldSlides',
    links: [{ title: 'Presentations', href: '/presentations' }],
  },
  {
    title: 'WeldChat',
    links: [
      { title: 'Channels', href: '/channels' },
      { title: 'Channel Members', href: '/channel-members' },
      { title: 'Messages', href: '/chat-messages' },
      { title: 'Record chats', href: '/record-chats' },
      { title: 'Drafts', href: '/chat-drafts' },
      { title: 'Bookmarks', href: '/chat-bookmarks' },
      { title: 'Sections', href: '/chat-sections' },
    ],
  },
  {
    title: 'WeldCalendar',
    links: [
      { title: 'Calendars', href: '/calendars' },
      { title: 'Events', href: '/calendar-events' },
    ],
  },
  {
    title: 'WeldDrive',
    links: [
      { title: 'Files', href: '/files' },
      { title: 'Folders', href: '/folders' },
      { title: 'Drive', href: '/drive' },
    ],
  },
  {
    title: 'WeldMail',
    links: [
      { title: 'Sending Mail', href: '/sending-mail' },
      { title: 'Mail Accounts', href: '/mail-accounts' },
      { title: 'Messages', href: '/mail-messages' },
      { title: 'Threads', href: '/mail-threads' },
      { title: 'Labels', href: '/mail-labels' },
      { title: 'Folders', href: '/mail-folders' },
      { title: 'Drafts', href: '/mail-drafts' },
      { title: 'Attachments', href: '/mail-attachments' },
    ],
  },
  {
    title: 'WeldBound',
    links: [
      { title: 'Overview', href: '/weldbound' },
      { title: 'Contacts', href: '/bound-contacts' },
      { title: 'Campaigns', href: '/bound-campaigns' },
    ],
  },
  {
    title: 'WeldSocial',
    links: [
      { title: 'Accounts', href: '/social-accounts' },
      { title: 'Posts', href: '/social-posts' },
      { title: 'Campaigns', href: '/social-campaigns' },
      { title: 'Media', href: '/social-media' },
      { title: 'Analytics', href: '/social-analytics' },
    ],
  },
  {
    title: 'WeldBooks',
    links: WELDBOOKS_NAV_LINKS,
  },
  {
    title: 'WeldHost',
    links: [
      { title: 'Domains', href: '/domains' },
      { title: 'DNS Zones', href: '/dns-zones' },
      { title: 'DNS Records', href: '/dns-records' },
    ],
  },
  {
    title: 'WeldConnect',
    links: [
      { title: 'Workflows', href: '/workflows' },
      { title: 'Webhooks', href: '/webhooks' },
      { title: 'Square', href: '/square' },
    ],
  },
  {
    title: 'WeldPanel',
    links: [
      { title: 'Analytics', href: '/panel' },
      { title: 'Reports and Dashboards', href: '/panel-reports' },
    ],
  },
  {
    title: 'WeldMerge',
    links: [{ title: 'Security', href: '/merge-security' }],
  },
  {
    title: 'WeldApps',
    links: [
      { title: 'Apps', href: '/user-apps' },
      { title: 'App Storage', href: '/app-storage' },
      { title: 'App Tokens', href: '/app-tokens' },
    ],
  },
  {
    title: 'Workspace',
    links: [
      { title: 'Workspace and Members', href: '/workspace' },
      { title: 'Legal Entities', href: '/legal-entities' },
      { title: 'App Analytics', href: '/analytics' },
      { title: 'Audit Logs', href: '/audit-logs' },
      { title: 'OData feed (BI)', href: '/odata' },
    ],
  },
]
