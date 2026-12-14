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
      { title: 'Whiteboards (deprecated)', href: '/whiteboards' },
    ],
  },
  {
    title: 'WeldBoard',
    links: [{ title: 'Boards', href: '/boards' }],
  },
  {
    title: 'WeldChat',
    links: [
      { title: 'Channels', href: '/channels' },
      { title: 'Channel Members', href: '/channel-members' },
      { title: 'Messages', href: '/chat-messages' },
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
    title: 'WeldReach',
    links: [
      { title: 'Overview', href: '/weldreach' },
      { title: 'Campaigns', href: '/reach-campaigns' },
      { title: 'Prospects', href: '/reach-prospects' },
      { title: 'Lists', href: '/reach-lists' },
      { title: 'Suppressions', href: '/reach-suppressions' },
      { title: 'Threads', href: '/reach-threads' },
      { title: 'Mailboxes', href: '/reach-mailboxes' },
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
    title: 'WeldBooks',
    links: WELDBOOKS_NAV_LINKS,
  },
  {
    title: 'Workspace',
    links: [
      { title: 'Audit Logs', href: '/audit-logs' },
      { title: 'OData feed (BI)', href: '/odata' },
    ],
  },
]
