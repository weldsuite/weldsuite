// i18n-ignore-file: the App Store's listings, shown as written; not UI copy
/**
 * The WeldSuite App Store: every first-party app it lists, in the order it
 * lists them, with the store page's copy, links and flags.
 *
 * The store is code, not data: there is no catalog table to seed and no
 * staff switch. To list, unlist or change an app, change this file and run
 * `pnpm rust:catalogs`, which writes it to `rust/catalogs/app-store.json`
 * for the Rust backend (`weldsuite_catalogs::app_store`). The backend serves
 * it at `/api/app-catalog` and onboarding's available apps, and checks
 * installs and access requests against it.
 *
 * Codes match the app codes of `PERMISSION_APPS` and the platform's app
 * registry (`apps/web/platform/lib/apps/app-registry.ts`).
 */

export interface AppStoreStep {
  title: string;
  description: string;
}

/**
 * One picture of an app's gallery: a real screen filled with the made-up
 * company Velvoort Cycles, captured by `pnpm --filter docs capture-app-store`
 * (`apps/web/docs/scripts/app-store/<code>.mjs`) and served by the platform
 * from `apps/web/platform/public/app-store/<code>/<n>.webp`.
 */
export interface AppStoreScreenshot {
  /** Path on the platform's own origin: `/app-store/<code>/<n>.webp`. */
  url: string;
  /** What the picture shows, in one sentence. */
  alt: string;
}

export interface AppStoreListing {
  code: string;
  name: string;
  description: string;
  /** A lucide icon name. */
  icon: string;
  category: string;
  path: string;
  overview: string;
  features: string[];
  howItWorks: AppStoreStep[];
  version: string;
  provider: string;
  verified: boolean;
  /** ISO date. */
  releasedAt: string;
  websiteUrl: string | null;
  documentationUrl: string | null;
  contactUrl: string | null;
  /**
   * On request only: a workspace asks for access and staff approve it before
   * the app can be installed (WeldReach, ADR REACH-003).
   */
  requiresApproval?: boolean;
  /** Listed as a beta (`GET /api/app-catalog/beta`). */
  beta?: boolean;
  /** The gallery at the top of the app's page, in order (8:5, 1920 × 1200). */
  screenshots: AppStoreScreenshot[];
}

const WEBSITE_BASE = 'https://weldsuite.eu';
const HELP_BASE = 'https://help.weldsuite.eu';
const SUPPORT_EMAIL = 'mailto:support@weldsuite.eu';

export const APP_STORE: readonly AppStoreListing[] = [
  {
    code: 'weldcrm',
    name: 'WeldCRM',
    description: 'Keep your customers, contacts and deals in one place, with every email, call and meeting next to them.',
    icon: 'Users',
    category: 'Sales & Marketing',
    path: '/weldcrm',
    overview:
      'WeldCRM is the customer system of record for your whole company — not just sales. Capture every lead from your website, inbox, helpdesk, and live chat into one timeline. Move deals through visual pipelines, log calls and meetings without leaving the page, and let WeldAgent draft the follow-up email while you read the transcript. Because WeldCRM shares contacts with WeldMail, WeldDesk, and WeldBooks, every conversation, ticket, and invoice is one click away from the contact card.',
    features: [
      'Unified contact, company, lead, and opportunity records with custom fields',
      'Drag-and-drop pipelines with weighted forecasting and stage automations',
      'Email, call, and meeting activity logged automatically through WeldMail and WeldMeet',
      'AI call intelligence — transcripts, summaries, action items, and sentiment per call',
      'Lead scoring, segmentation, and saved smart views',
      'Import wizard for HubSpot, Pipedrive, Salesforce, and CSV',
    ],
    howItWorks: [
      { title: 'Import contacts', description: 'Bring your contacts in from CSV, Google, or another CRM in under a minute.' },
      { title: 'Set up your pipeline', description: 'Define your sales stages and forecast targets per pipeline.' },
      { title: 'Connect your inbox', description: 'Link WeldMail so every email is auto-attached to the right contact.' },
      { title: 'Sell', description: 'Move deals through stages, log calls, and let WeldAgent draft follow-ups.' },
    ],
    version: '2.4.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2024-02-12',
    websiteUrl: `${WEBSITE_BASE}/products/crm`,
    documentationUrl: `${HELP_BASE}/weldcrm`,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/weldcrm/1.webp', alt: 'Dealer deals moving through the sales pipeline, from first call to won' },
      { url: '/app-store/weldcrm/2.webp', alt: 'Every dealer contact in one table, with their company, title and phone' },
      { url: '/app-store/weldcrm/3.webp', alt: 'Dealers and fleet customers in one table, with their contact details, industry and status' },
      { url: '/app-store/weldcrm/4.webp', alt: "A dealer's record open beside the list, with its owner, tags and company details" },
    ],
  },
  {
    code: 'welddesk',
    name: 'WeldDesk',
    description: 'Answer customer emails and chats from one shared inbox, and give customers a help center to find answers.',
    icon: 'Headphones',
    category: 'Customer Support',
    path: '/welddesk',
    overview:
      "WeldDesk turns scattered customer messages into a single, accountable inbox. Email, the website chat widget, and the helpcenter all land as tickets your team can route, reply to, and resolve together. Internal notes, @-mentions, SLAs, and CSAT surveys are built in. WeldAgent can draft replies grounded in your knowledge base, suggest the right article to share, and auto-tag tickets so you always know what's hot.",
    features: [
      'Unified inbox for email, embedded chat widget, and helpcenter contact forms',
      'Round-robin and load-balanced assignment with skills-based routing',
      'SLA targets, business hours, and breach alerts',
      'Internal notes, @-mentions, and side conversations with other teams',
      'Customer Satisfaction surveys (CSAT) sent on resolution',
      'AI reply drafting grounded in your published help articles',
    ],
    howItWorks: [
      { title: 'Connect a channel', description: 'Forward your support@ inbox or drop the chat widget on your site.' },
      { title: 'Set up departments', description: 'Create departments with their own routing rules and signatures.' },
      { title: 'Define SLAs', description: 'Pick first-response and resolution targets per priority.' },
      { title: 'Publish articles', description: 'Write help articles so WeldAgent can draft accurate replies.' },
      { title: 'Reply', description: 'Triage, reply, resolve. CSAT goes out automatically.' },
    ],
    version: '3.1.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2023-11-08',
    websiteUrl: `${WEBSITE_BASE}/products/helpdesk`,
    documentationUrl: `${HELP_BASE}/welddesk`,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/welddesk/1.webp', alt: 'A rider’s question about a display error, with the reply and an internal note for the team' },
      { url: '/app-store/welddesk/2.webp', alt: 'A warranty claim from a chat, with the ticket’s type, priority, team and frame number beside it' },
      { url: '/app-store/welddesk/3.webp', alt: 'Help center articles suggested for a rider’s question, ready to send as a link' },
      { url: '/app-store/welddesk/4.webp', alt: 'Support numbers for the last 30 days: response times, SLA, satisfaction and volume per day' },
    ],
  },
  {
    code: 'weldmail',
    name: 'WeldMail',
    description: "Your team's email in one inbox, right next to the customers, deals and tickets each message is about.",
    icon: 'Mail',
    category: 'Communication',
    path: '/weldmail',
    overview:
      "WeldMail is a full email client that lives inside WeldSuite. Connect Gmail, Outlook, or any IMAP/SMTP mailbox and every message is automatically linked to the matching contact, deal, or ticket. Send with templates, schedule for later, and see when recipients open. Shared mailboxes work like a lightweight helpdesk — assign, snooze, and resolve threads as a team without juggling labels.",
    features: [
      'Gmail, Outlook, and IMAP/SMTP support with OAuth where available',
      'Auto-linking of every message to the matching contact, deal, or ticket',
      'Shared team mailboxes with assignment, snooze, and resolve states',
      'Reusable templates with merge fields and scheduled send',
      'Open and click tracking with per-link metrics',
      'Inline drafting from WeldAgent for replies, summaries, and translations',
    ],
    howItWorks: [
      { title: 'Connect a mailbox', description: 'Sign in with Google, Microsoft, or paste IMAP/SMTP credentials.' },
      { title: 'Add a signature', description: 'Build a per-account signature with your branding.' },
      { title: 'Save templates', description: 'Turn your most-sent replies into reusable templates with merge fields.' },
      { title: 'Send', description: 'Compose, schedule, or let WeldAgent draft the first version.' },
    ],
    version: '2.0.1',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2024-04-02',
    websiteUrl: `${WEBSITE_BASE}/products/mail`,
    documentationUrl: `${HELP_BASE}/weldmail`,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/weldmail/1.webp', alt: 'The inbox with a dealer’s spring stock order open, its order form and delivery sheet attached' },
      { url: '/app-store/weldmail/2.webp', alt: 'A reply being written to a Copenhagen dealer who offers to host a test-ride day' },
      { url: '/app-store/weldmail/3.webp', alt: 'A new message to the battery supplier in the compose window' },
      { url: '/app-store/weldmail/4.webp', alt: 'The dealer’s contact card from WeldCRM next to her message' },
    ],
  },
  {
    code: 'weldflow',
    name: 'WeldFlow',
    description: 'Plan projects with tasks, sprints and boards, and see who is working on what and when it is due.',
    icon: 'FolderKanban',
    category: 'Productivity',
    path: '/weldflow',
    overview:
      "WeldFlow is built for teams that don't want to choose between Jira, Notion, and a whiteboard. Plan in sprints, organize in projects, brainstorm on whiteboards, and document decisions in nested docs — all sharing the same task graph. Time tracking, workload, and goals roll up automatically into per-project and per-person dashboards.",
    features: [
      'Projects, sprints, and tasks with subtasks, dependencies, and custom fields',
      'List, board, calendar, Gantt, and timeline views per project',
      'Whiteboards for diagrams and planning, with live multi-cursor editing',
      'Sheets — spreadsheet view of any task list with formulas',
      'Built-in time tracking that rolls up to billable invoices in WeldBooks',
      'Goals and OKRs that link to tasks and update from progress automatically',
    ],
    howItWorks: [
      { title: 'Create a project', description: 'Pick a template (Scrum, Kanban, Gantt) or start from scratch.' },
      { title: 'Invite the team', description: 'Add members and set per-project roles.' },
      { title: 'Plan a sprint', description: 'Create a sprint, drag in tasks, set capacity, kick off.' },
      { title: 'Track', description: 'Log time, update status, watch goals progress in real time.' },
    ],
    version: '4.0.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2023-09-19',
    websiteUrl: `${WEBSITE_BASE}/products/projects`,
    documentationUrl: `${HELP_BASE}/weldflow`,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/weldflow/1.webp', alt: 'The Cargo C3 launch project on a board, with tasks in columns from to do to done' },
      { url: '/app-store/weldflow/2.webp', alt: 'All of Velvoort’s projects in one list, with their status, priority, progress, owner and due date' },
      { url: '/app-store/weldflow/3.webp', alt: 'A Cargo C3 task opened beside the task list, with its description, details and subtasks' },
      { url: '/app-store/weldflow/4.webp', alt: 'My Tasks: the CEO’s tasks across every project, with status, priority and due date' },
    ],
  },
  {
    code: 'weldconnect',
    name: 'WeldConnect',
    description: 'Automate the work you keep repeating by connecting your apps, so one step sets off the next for you.',
    icon: 'Zap',
    category: 'Productivity',
    path: '/weldconnect',
    overview:
      'WeldConnect is the automation engine for your workspace. Build visual workflows that react to CRM events, schedules, webhooks, and integrations — then create records, notify teammates, call APIs, and chain into other apps.',
    features: [
      'Visual workflow editor with triggers, conditions, and actions',
      'Entity-event, schedule, webhook, and integration triggers',
      'Templates and AI-assisted workflow drafting',
      'Execution history with step-level logs and retry',
      'Variables, secrets, and inbound webhooks',
      'OAuth integrations and first-party connectors (WooCommerce, …)',
    ],
    howItWorks: [
      { title: 'Trigger', description: 'Start from an entity event, schedule, webhook, or connected app.' },
      { title: 'Build', description: 'Compose steps on the canvas — conditions, delays, and actions.' },
      { title: 'Connect', description: 'Link Slack, Gmail, and other integrations when you need them.' },
      { title: 'Run', description: 'Activate the workflow and watch executions in real time.' },
    ],
    version: '2.0.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2024-08-21',
    websiteUrl: `${WEBSITE_BASE}/products/connect`,
    documentationUrl: `${HELP_BASE}/weldconnect`,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/weldconnect/1.webp', alt: "Velvoort's workflows, from webshop orders to invoices and warranty claims to tickets, with their trigger and status" },
      { url: '/app-store/weldconnect/2.webp', alt: 'The warranty-claim workflow in the editor, with the AI step open: it sorts each claim into battery, motor, display error or frame and parts' },
      { url: '/app-store/weldconnect/3.webp', alt: 'Run history: every workflow run with its status, trigger and duration, and the one that failed' },
    ],
  },
  {
    code: 'weldhost',
    name: 'WeldHost',
    description: 'Buy and manage your domains, set up DNS records and forward email addresses, all from your workspace.',
    icon: 'Globe',
    category: 'Infrastructure',
    path: '/weldhost',
    overview:
      "WeldHost handles the boring infrastructure side of running a business. Buy a domain, manage DNS records with sane defaults, set up email forwarding to your real inbox, and let WeldHost auto-issue and renew SSL. When you launch a website with WeldCommerce, WeldHost wires the DNS, certs, and CDN for you in one click.",
    features: [
      'Domain registration across .com, .nl, .eu, .io, and 200+ TLDs',
      'DNS management with templates for Google Workspace, Microsoft 365, and SPF/DKIM/DMARC',
      'Free SSL via Let\'s Encrypt — auto-issued and auto-renewed',
      'Email forwarding (catch-all and per-address) without a full mailbox',
      'One-click site connect for WeldCommerce stores and WeldSuite portals',
      'Domain transfer in/out with EPP-code workflow',
    ],
    howItWorks: [
      { title: 'Search', description: 'Type a domain and see availability + price across TLDs.' },
      { title: 'Register', description: 'Check out — WHOIS privacy is on by default.' },
      { title: 'Wire it up', description: 'Use a template to add Google/Microsoft DNS records, or point to a WeldSuite app.' },
      { title: 'Launch', description: 'SSL auto-issues. You\'re live.' },
    ],
    version: '1.3.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2024-06-04',
    websiteUrl: `${WEBSITE_BASE}/products/host`,
    documentationUrl: `${HELP_BASE}/weldhost`,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/weldhost/1.webp', alt: "Velvoort's domains in one list, with their registrar, renewal date and status" },
      { url: '/app-store/weldhost/2.webp', alt: "The DNS records of velvoort.eu: the webshop's addresses, WeldMail's MX, SPF, DKIM and DMARC records, and the Ride app's API" },
      { url: '/app-store/weldhost/3.webp', alt: 'Connecting velvoort.at, registered elsewhere: after the ownership check, WeldHost finds its DNS records to copy over' },
    ],
  },
  {
    code: 'welddrive',
    name: 'WeldDrive',
    description: 'All the files your team uploads across WeldSuite, kept together in folders you can search and share.',
    icon: 'HardDrive',
    category: 'Productivity',
    path: '/welddrive',
    overview:
      'WeldDrive is the file system underneath WeldSuite. Every attachment you drop in a ticket, email, project, or invoice lands here automatically — versioned, searchable, and sharable with link permissions. Upload directly, drag entire folders, or sync a local folder via the desktop app. Files inherit access from the record they\'re attached to, so nothing is silently public.',
    features: [
      'Auto-collected from every WeldSuite app — no manual uploading required',
      'Folder structure, tags, and full-text search (including PDFs and Office docs)',
      'Versioning with restore-to-previous and side-by-side preview',
      'Public share links with expiry, password, and download limits',
      'In-line preview for images, PDFs, video, audio, and Office docs',
      'Per-file permissions inherited from the record it\'s attached to',
    ],
    howItWorks: [
      { title: 'Use WeldSuite', description: 'Files attached anywhere appear in WeldDrive automatically.' },
      { title: 'Organize', description: 'Move, tag, or pin the files you reference often.' },
      { title: 'Share', description: 'Generate a share link with the access controls you need.' },
      { title: 'Find', description: 'Search across content, not just filenames.' },
    ],
    version: '1.2.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2024-09-30',
    websiteUrl: `${WEBSITE_BASE}/products/drive`,
    documentationUrl: `${HELP_BASE}/welddrive`,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/welddrive/1.webp', alt: "Velvoort's drive: team folders, launch plans, price lists and videos in one list" },
      { url: '/app-store/welddrive/2.webp', alt: "The technical drawings folder, with a frame drawing's details and who can open it" },
      { url: '/app-store/welddrive/3.webp', alt: 'Sharing the Cargo C3 photos folder: the launch team can edit, sales can view' },
    ],
  },
  {
    code: 'weldknow',
    name: 'WeldKnow',
    description: 'Write down how your team works in pages you can nest, link and search, so everyone finds answers fast.',
    icon: 'BookOpen',
    category: 'Productivity',
    path: '/weldknow',
    overview:
      'WeldKnow is your team\'s shared brain. Build a workspace wiki out of nested pages with a Notion-style block editor — document processes, onboarding guides, meeting notes, and internal handbooks. Organize pages into spaces, pin favorites, restore older versions, and find anything through global search.',
    features: [
      'Nested page tree organized into spaces (team-wide or private)',
      'Block-based rich-text editor with slash commands, images, and tables',
      'Version history with automatic snapshots and one-click restore',
      'Per-user favorites pinned to the top of the sidebar',
      'Trash with restore for accidentally deleted pages',
      'Pages surface in WeldSuite global search',
    ],
    howItWorks: [
      { title: 'Create a space', description: 'Group related knowledge — a team, a product, a process area.' },
      { title: 'Write pages', description: 'Use the block editor; nest pages to any depth.' },
      { title: 'Organize', description: 'Drag pages into place, add icons and covers, favorite what you use daily.' },
      { title: 'Find', description: 'Search titles and content from anywhere in WeldSuite.' },
    ],
    version: '1.0.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2026-07-01',
    websiteUrl: `${WEBSITE_BASE}/products/know`,
    documentationUrl: `${HELP_BASE}/weldknow`,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/weldknow/1.webp', alt: 'A service manual page with a table of display error codes, while two teammates read along' },
      { url: '/app-store/weldknow/2.webp', alt: "The dealer handbook's checklist for running a test-ride day" },
      { url: '/app-store/weldknow/3.webp', alt: 'Adding a block to a workshop guide: headings, lists, tables, callouts and more' },
      { url: '/app-store/weldknow/4.webp', alt: 'The members of the Service manual teamspace and what each of them can do' },
    ],
  },
  {
    code: 'weldchat',
    name: 'WeldChat',
    description: 'Talk with your team in channels, direct messages and threads, and start a quick call when that is easier.',
    icon: 'MessageCircle',
    category: 'Communication',
    path: '/weldchat',
    overview:
      "WeldChat is internal team chat that doesn't pull you into another tab. Channels for teams and projects, DMs for one-on-ones, threads to keep noise out of the main channel, and huddles for quick voice. Because WeldChat shares the WeldSuite identity layer, mentions, files, and tasks all link bidirectionally with your other apps — start a thread from a ticket, turn a message into a task, share a deal card inline.",
    features: [
      'Public and private channels per team or project',
      'Threads, reactions, pins, bookmarks, and saved messages',
      'Voice huddles with screen-share for ad-hoc syncs',
      'Inline previews for WeldCRM contacts, WeldDesk tickets, and WeldFlow tasks',
      'Searchable archive across every channel you can read',
      'Notifications you can actually tune — per channel, per keyword, per schedule',
    ],
    howItWorks: [
      { title: 'Create channels', description: 'Spin up a channel per team or project. Set who can post.' },
      { title: 'Invite', description: 'Add teammates. They get a DM thread automatically.' },
      { title: 'Talk', description: 'Drop links to tickets, deals, and tasks — they render as cards.' },
      { title: 'Tune notifications', description: 'Set per-channel quiet hours and keyword alerts.' },
    ],
    version: '1.0.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2025-02-17',
    websiteUrl: `${WEBSITE_BASE}/products/chat`,
    documentationUrl: `${HELP_BASE}/weldchat`,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/weldchat/1.webp', alt: 'The Cargo C3 launch channel, with a shared colour board, the launch plan and reactions' },
      { url: '/app-store/weldchat/2.webp', alt: 'A thread beside the channel: the team plans around the frame sign-off' },
      { url: '/app-store/weldchat/3.webp', alt: 'The customer care team working through a run of E30 error tickets' },
      { url: '/app-store/weldchat/4.webp', alt: 'A direct message about a dealer agreement, with the contract attached' },
    ],
  },
  {
    code: 'weldcalendar',
    name: 'WeldCalendar',
    description: 'See your meetings, deadlines and planned work in one calendar, and let people book time with you.',
    icon: 'CalendarDays',
    category: 'Productivity',
    path: '/weldcalendar',
    overview:
      "WeldCalendar pulls your Google or Microsoft calendar into WeldSuite and lays your tasks, deadlines, and project milestones on top. Time-block work from WeldConnect by dragging it onto a slot. See your team's availability without setting up a separate scheduling tool. Built-in booking pages let prospects pick a time without back-and-forth email.",
    features: [
      'Two-way sync with Google Calendar and Microsoft 365',
      'Drag tasks from WeldConnect onto your calendar to time-block them',
      'Team view with per-person availability and meeting density',
      'Public booking pages with round-robin and per-meeting-type rules',
      'Auto-create WeldMeet video links on accepted invites',
      'Project deadlines and sprint dates overlaid as ghost events',
    ],
    howItWorks: [
      { title: 'Connect', description: 'Sign in with Google or Microsoft.' },
      { title: 'Set hours', description: 'Mark your working hours and quiet times.' },
      { title: 'Publish booking', description: 'Create a booking page (sales call, intro chat, demo) and share the link.' },
      { title: 'Plan', description: 'Drag tasks onto open slots to commit to your day.' },
    ],
    version: '1.4.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2024-07-18',
    websiteUrl: `${WEBSITE_BASE}/products/calendar`,
    documentationUrl: `${HELP_BASE}/weldcalendar`,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/weldcalendar/1.webp', alt: 'A week of dealer visits, test rides, a roadshow stop and team meetings' },
      { url: '/app-store/weldcalendar/2.webp', alt: 'The month at a glance, with a dealer visit open showing its place, time and guests' },
      { url: '/app-store/weldcalendar/3.webp', alt: 'The hours people can book a test ride, set per weekday next to the week they fill' },
      { url: '/app-store/weldcalendar/4.webp', alt: 'A new meeting being planned, with three colleagues invited and a video call added' },
    ],
  },
  {
    code: 'weldmeet',
    name: 'WeldMeet',
    description: 'Hold video meetings in your browser and get a recording, a transcript and a short summary afterwards.',
    icon: 'Video',
    category: 'Communication',
    path: '/weldmeet',
    overview:
      "WeldMeet is video conferencing built for sales and support. Click a contact, click Meet — the link is in their inbox. Every call records, transcribes, and summarizes automatically; the summary, action items, and full transcript land on the contact card in WeldCRM (or the ticket in WeldDesk). The Meeting Bot can join your Google Meet, Zoom, or Teams calls too, so you don't have to migrate.",
    features: [
      'HD video and screen share with up to 100 participants',
      'AI transcription and summary in 30+ languages',
      'Automatic action-item extraction with assignees',
      'Recording stored in WeldDrive, transcript searchable in WeldCRM',
      'Meeting Bot for Google Meet, Zoom, and Microsoft Teams',
      'Booking pages from WeldCalendar create WeldMeet links automatically',
    ],
    howItWorks: [
      { title: 'Start a meeting', description: 'Click Meet on any contact — the link goes in their inbox.' },
      { title: 'Talk', description: 'Recording and live transcript run in the background.' },
      { title: 'Review', description: 'After the call, summary + action items appear on the contact.' },
      { title: 'Follow up', description: 'WeldAgent drafts the follow-up email from the transcript.' },
    ],
    version: '2.2.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2024-05-14',
    websiteUrl: `${WEBSITE_BASE}/products/meet`,
    documentationUrl: `${HELP_BASE}/weldmeet`,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/weldmeet/1.webp', alt: 'Start or join a meeting, with the weekly dealer call live and the next meetings below' },
      { url: '/app-store/weldmeet/2.webp', alt: 'Upcoming meetings with dealers and the team, with organizer and participants' },
      { url: '/app-store/weldmeet/3.webp', alt: 'Past meetings grouped by week, with who took part and how long each lasted' },
    ],
  },
  {
    code: 'weldcommerce',
    name: 'WeldCommerce',
    description: 'Keep one product catalogue and one list of orders for your online shop and every other place you sell.',
    icon: 'ShoppingBag',
    category: 'Sales & Marketing',
    path: '/weldcommerce',
    overview:
      "WeldCommerce keeps your products and orders in one place, whether they come from your own shop, your B2B customers, your sales team or Shopify and WooCommerce. Build your shop on the storefront API, take payments through your own Mollie account, charge the right EU VAT, and let WeldStash pick and ship every order.",
    features: [
      'One catalogue with variants and categories',
      'Orders from your shop, B2B customers, sales and Shopify / WooCommerce in one list',
      'Headless storefront API with a TypeScript SDK and a starter shop',
      'Checkout with Mollie on your own account',
      'EU VAT by destination (OSS) and reverse charge for businesses',
      'B2B buyers with approvals, pay on invoice and quick reorder',
    ],
    howItWorks: [
      { title: 'Add your products', description: 'Create products and variants, or import them from Shopify or WooCommerce.' },
      { title: 'Open a sales channel', description: 'Get keys for your shop, set its currency, countries and shipping rates.' },
      { title: 'Take orders', description: 'Orders from every channel land in one list and go to WeldStash for picking.' },
      { title: 'Get paid', description: 'Mollie payments and WeldBooks invoices, with the right VAT for each country.' },
    ],
    version: '0.1.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2026-11-20',
    websiteUrl: `${WEBSITE_BASE}/products/commerce`,
    documentationUrl: `${HELP_BASE}/weldcommerce`,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/weldcommerce/1.webp', alt: 'The webshop overview: revenue over 30 days, open orders and the latest orders from riders and dealers' },
      { url: '/app-store/weldcommerce/2.webp', alt: 'The product catalogue: e-bikes and accessories with price, variants and stock' },
      { url: '/app-store/weldcommerce/3.webp', alt: 'The Stad S8 city bike with its nine variants by frame size and colour, each with its own stock' },
      { url: '/app-store/weldcommerce/4.webp', alt: 'Categories for the webshop: e-bikes, accessories and service plans, and one filled automatically' },
    ],
  },
  {
    code: 'weldads',
    name: 'WeldAds',
    description: 'Create ad campaigns, set their budgets and pause or start them, with all your ad accounts in one list.',
    icon: 'Megaphone',
    category: 'Sales & Marketing',
    path: '/weldads',
    overview:
      'WeldAds keeps your ad accounts and campaigns in one place inside WeldSuite: each campaign with its objective, status and daily or lifetime budget.',
    features: [
      'Create and edit campaigns on selected ad accounts',
      'Set an objective and a daily or lifetime budget',
      'Pause and activate campaigns',
      'See campaigns across ad accounts in one list',
    ],
    howItWorks: [
      { title: 'Select accounts', description: 'Choose the ad accounts campaigns are created on.' },
      { title: 'Plan', description: 'Create campaigns with an objective and a budget.' },
      { title: 'Manage', description: 'Pause, activate and edit campaigns from the WeldAds dashboard.' },
    ],
    version: '1.0.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2026-08-22',
    websiteUrl: WEBSITE_BASE,
    documentationUrl: `${HELP_BASE}/weldads`,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/weldads/1.webp', alt: 'Ad campaigns for the Cargo C3 launch and the spring test rides, per ad account and status' },
      { url: '/app-store/weldads/2.webp', alt: 'A new campaign for Cargo C3 test rides in Köln and Düsseldorf, with its ad account, objective and budgets' },
      { url: '/app-store/weldads/3.webp', alt: 'The ad accounts WeldAds plans campaigns on, switched on per country and purpose' },
    ],
  },
  {
    code: 'weldbooks',
    name: 'WeldBooks',
    description: 'Do your bookkeeping in one place: send invoices, pay bills, match bank payments and file your VAT.',
    icon: 'Calculator',
    category: 'Finance',
    path: '/weldbooks',
    overview:
      'WeldBooks is full double-entry accounting built into WeldSuite. Run multiple legal entities (BV, GmbH, Ltd, Inc, sole prop) from the same workspace, each with its own chart of accounts, tax rates, invoice numbering, and filing setup. Multi-currency works end-to-end with historical ECB rates and automatic FX gain/loss postings. Launches with first-class Netherlands support — quarterly BTW with SBR/XBRL filing to Digipoort — and the jurisdiction adapter pattern lets us add other countries without schema changes.',
    features: [
      'Multiple legal entities per workspace, each fully scoped',
      'Customer invoices and supplier bills with per-entity numbering',
      'Chart of accounts seeded per jurisdiction (Dutch RGS out of the box)',
      'Bank import via MT940 / CAMT.053 / CSV with auto-reconciliation rules',
      'Multi-currency with historical ECB rates and realized FX gain/loss postings',
      'Dutch BTW: quarterly rubrieken calculation and SBR/XBRL filing to Digipoort',
      'Reports: P&L, balance sheet, trial balance, aged AR/AP, cash flow',
      'Recurring invoices, credit notes, payment reminders, approval workflows',
    ],
    howItWorks: [
      { title: 'Create entity', description: 'Add your legal entity — jurisdiction adapter seeds COA + tax rates.' },
      { title: 'Connect bank', description: 'Import a statement; transactions land ready for reconciliation.' },
      { title: 'Invoice', description: 'Send your first invoice — numbering, tax, and PDF render per entity.' },
      { title: 'Reconcile', description: 'Match payments to invoices with one-click suggestions.' },
      { title: 'File', description: 'At period end, generate and file your VAT return directly from the app.' },
    ],
    version: '1.0.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2026-01-15',
    websiteUrl: `${WEBSITE_BASE}/products/books`,
    documentationUrl: `${HELP_BASE}/weldbooks`,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/weldbooks/1.webp', alt: "This year's revenue, costs and profit, with the cash in the bank and what customers owe" },
      { url: '/app-store/weldbooks/2.webp', alt: 'Invoices to dealers, with what is paid, open and overdue' },
      { url: '/app-store/weldbooks/3.webp', alt: 'A draft invoice for four cargo bikes, next to a preview of the PDF' },
      { url: '/app-store/weldbooks/4.webp', alt: 'The VAT return for the third quarter, box by box' },
    ],
  },
  {
    code: 'weldcall',
    name: 'WeldCall',
    description: 'Make and take business calls in your browser, and find every call on the customer it belongs to.',
    icon: 'Phone',
    category: 'Communication',
    path: '/weldcall',
    overview:
      "WeldCall is cloud telephony built into WeldSuite. Provision local and international numbers, take calls from your browser or mobile, and route inbound traffic through an IVR with business hours and skills-based queues. Every call automatically logs against the matching contact, lead, or deal in WeldCRM with a recording, voicemail-to-text transcript, and AI summary. Click-to-call works from any record across the suite, so picking up the phone never means losing context.",
    features: [
      'Inbound and outbound calling from web, desktop, and mobile apps',
      'Number provisioning and porting across 50+ countries',
      'Visual IVR builder with menus, business hours, and conditional routing',
      'Call queues with round-robin, skills-based, and overflow assignment',
      'Automatic logging to WeldCRM contacts, leads, deals, and WeldDesk tickets',
      'Call recording with retention policies and consent prompts',
      'Voicemail-to-text and AI call summaries with action items',
      'Click-to-call from any contact, ticket, or deal in WeldSuite',
    ],
    howItWorks: [
      { title: 'Pick a number', description: 'Provision a local or toll-free number — or port your existing one.' },
      { title: 'Build your IVR', description: 'Drag together your menu, business hours, and overflow rules.' },
      { title: 'Set up queues', description: 'Add agents to queues with skills, priorities, and wrap-up codes.' },
      { title: 'Connect WeldCRM', description: 'Calls auto-log to the matching contact or deal — no manual logging.' },
      { title: 'Go live', description: 'Take calls in the browser. Recordings, transcripts, and summaries appear on the contact.' },
    ],
    version: '1.0.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2026-05-04',
    websiteUrl: `${WEBSITE_BASE}/products/call`,
    documentationUrl: `${HELP_BASE}/weldcall`,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/weldcall/1.webp', alt: 'Calls with dealers and riders from the office and customer care lines, grouped by day' },
      { url: '/app-store/weldcall/2.webp', alt: 'A call to a dealer in Amsterdam in progress, with the people on the call and the mute, keypad and hold buttons' },
      { url: '/app-store/weldcall/3.webp', alt: 'Dealer contacts and riders with their phone numbers and how often each was called' },
    ],
  },
  {
    code: 'social',
    name: 'WeldSocial',
    description: 'Plan your social media posts on one calendar and publish them to all your accounts at the right time.',
    icon: 'Share2',
    category: 'Sales & Marketing',
    path: '/social',
    overview:
      'WeldSocial is your team\'s social media planner. Draft posts for Instagram, X, LinkedIn, Facebook, and TikTok, attach media, and plan them on a visual content calendar. Route them through an approval workflow and group them into campaigns — all without leaving WeldSuite.',
    features: [
      'Multi-channel composer with media and planned times',
      'Visual content calendar and queue with drag-to-reschedule',
      'Approval workflows, campaigns, and team roles',
      'Drafts and labels',
    ],
    howItWorks: [
      { title: 'Compose a post', description: 'Write once, attach media, and pick the channels it is meant for.' },
      { title: 'Plan it', description: 'Drop it on the calendar with the time you want it to go out.' },
      { title: 'Get it approved', description: 'Send it through the approval workflow before it is final.' },
    ],
    version: '1.0.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2026-06-30',
    websiteUrl: WEBSITE_BASE,
    documentationUrl: `${HELP_BASE}/social`,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/social/1.webp', alt: 'The content calendar for next month, with Cargo C3 teasers and winter riding tips planned' },
      { url: '/app-store/social/2.webp', alt: 'A new post for the Cargo C3 launch in the composer, with its channels, image and planned time' },
      { url: '/app-store/social/3.webp', alt: 'Drafts for the launch with their images and the channels each is meant for' },
      { url: '/app-store/social/4.webp', alt: 'Launch posts waiting for approval, with review notes and approve or reject buttons' },
    ],
  },
  {
    code: 'weldpass',
    name: 'WeldPass',
    description: 'Share passwords safely with your team, and keep your app secrets encrypted and in sync with your hosting.',
    icon: 'KeyRound',
    category: 'Infrastructure',
    path: '/weldpass',
    overview:
      'WeldPass keeps the environment variables your apps run on out of chat threads and .env files on laptops. Every value is encrypted with a key that never leaves the worker, split across environments like development, preview and production, and pushed to Cloudflare Workers, Cloudflare Pages or Vercel on demand — or automatically, the moment it changes. Listing secrets and reading them are separate permissions, so a developer can manage the inventory without ever seeing a production credential, and every reveal is recorded.',
    features: [
      'Envelope encryption — a per-secret data key, a per-project key, and a root key held only by the worker',
      'Push sync to Cloudflare Workers, Cloudflare Pages and Vercel, manually or on every change',
      'Separate "view names" and "reveal values" permissions, so read access is not blanket access',
      'Full version history with one-click restore of any earlier value',
      'Import and export .env files, so moving an existing project over takes one paste',
      'Audit trail covering every write and every reveal, with who and when',
    ],
    howItWorks: [
      {
        title: 'Create a project',
        description: 'Development, preview and production environments are set up for you.',
      },
      {
        title: 'Bring your secrets',
        description: 'Paste an existing .env file or add values one at a time.',
      },
      {
        title: 'Connect a target',
        description: 'Add a Cloudflare or Vercel API token and point an environment at a Worker, Pages project or Vercel project.',
      },
      {
        title: 'Push',
        description: 'Sync on demand, or let a change to any secret push itself.',
      },
    ],
    version: '1.0.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2026-09-10',
    websiteUrl: `${WEBSITE_BASE}/products/pass`,
    documentationUrl: `${HELP_BASE}/weldpass`,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/weldpass/1.webp', alt: "Velvoort's shared logins, keys and cards in one list, across the Engineering, Webshop, Finance and Marketing vaults" },
      { url: '/app-store/weldpass/2.webp', alt: 'The webshop admin login opened: username, a masked password, a one-time code and the site it belongs to' },
      { url: '/app-store/weldpass/3.webp', alt: 'Password health: the logins with a weak, reused or old password, worst first' },
    ],
  },
  {
    code: 'weldsheets',
    name: 'WeldSheets',
    description: 'Work on spreadsheets together, with the formulas and formatting you already know from Excel.',
    icon: 'FileSpreadsheet',
    category: 'Productivity',
    path: '/weldsheets',
    overview:
      'WeldSheets is a spreadsheet built into WeldSuite. It speaks the same formula language as Excel — over 330 functions, from SUM and XLOOKUP to FILTER, SORT and financial maths — with number formats, merged cells, frozen rows and multiple sheets per workbook. Results that hold several values spill into the cells next to them, and Dutch users type formulas with semicolons and decimal commas as they are used to.',
    features: [
      'Over 330 Excel-compatible functions, including dynamic arrays like FILTER, SORT and UNIQUE',
      'Number, currency, percent and date formats, in English and Dutch notation',
      'Bold, colours, borders, alignment, wrapping, merged cells and frozen rows and columns',
      'Multiple sheets per spreadsheet, with references between them',
      'Copy and paste to and from Excel and Google Sheets',
      'Undo and redo for every change',
    ],
    howItWorks: [
      {
        title: 'Create a spreadsheet',
        description: 'Start from a blank sheet in WeldSheets.',
      },
      {
        title: 'Type or paste your data',
        description: 'Numbers, dates and amounts are recognised as you type; paste straight from Excel.',
      },
      {
        title: 'Add formulas',
        description: 'Type = and pick a function; click cells to put their references in the formula.',
      },
    ],
    version: '0.1.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2026-10-23',
    websiteUrl: `${WEBSITE_BASE}/products/sheets`,
    documentationUrl: `${HELP_BASE}/weldsheets`,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/weldsheets/1.webp', alt: 'Sales by account for 2026 per quarter, with totals and a chart comparing each quarter with 2025' },
      { url: '/app-store/weldsheets/2.webp', alt: "Velvoort's spreadsheets in one list, newest first" },
      { url: '/app-store/weldsheets/3.webp', alt: 'The Cargo C3 bill of materials with the cost-per-bike formula open and its range outlined' },
    ],
  },
  {
    code: 'welddocs',
    name: 'WeldDocs',
    description: 'Write documents together in real time, with tables, images and page numbers, and open your Word files.',
    icon: 'FileText',
    category: 'Productivity',
    path: '/welddocs',
    overview:
      'WeldDocs is a word processor built into WeldSuite. Write letters, reports and contracts on real pages, with headings and styles, lists, tables, images, headers and footers, page numbers and footnotes. Several people can edit the same document at once and see each other’s cursors, and you can comment, suggest changes and share a document with colleagues. Open a Word file, or export to Word or PDF, with the layout intact.',
    features: [
      'Paged layout with A4 or Letter, margins, orientation, headers, footers and page numbers',
      'Styles, lists, tables, images, links and footnotes',
      'Live co-editing with cursors, comments and suggested changes',
      'Share a document with colleagues as owner, editor, commenter or viewer',
      'Open and save Word (.docx) files and export to PDF',
      'Undo and redo for every change',
    ],
    howItWorks: [
      {
        title: 'Create a document',
        description: 'Start from a blank page in WeldDocs, or open a Word file.',
      },
      {
        title: 'Write and format',
        description: 'Use styles for headings and lists, and add tables, images and page numbers.',
      },
      {
        title: 'Share and edit together',
        description: 'Invite colleagues; everyone sees changes as they are typed.',
      },
    ],
    version: '0.1.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2026-10-24',
    websiteUrl: `${WEBSITE_BASE}/products/docs`,
    documentationUrl: `${HELP_BASE}/welddocs`,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/welddocs/1.webp', alt: 'The Cargo C3 launch plan open in the editor, with headings, a milestone table and lists' },
      { url: '/app-store/welddocs/2.webp', alt: 'The 2027 dealer agreement with suggested changes, listed beside the text to accept or reject' },
      { url: '/app-store/welddocs/3.webp', alt: "Velvoort's documents in one list, newest first" },
    ],
  },
  {
    code: 'weldslides',
    name: 'WeldSlides',
    description: 'Make presentations with themes and animations, present with speaker notes and open PowerPoint files.',
    icon: 'Presentation',
    category: 'Productivity',
    path: '/weldslides',
    overview:
      'WeldSlides is a presentation app built into WeldSuite, next to WeldDocs and WeldSheets. Build slides from layouts and themes, add text, pictures, shapes, tables, charts and video, and bring them to life with transitions and animations, Morph included. Several people can edit the same deck at once. Present full screen with a presenter view of your notes and the next slide, or present inside a WeldMeet meeting. Publish a deck as a link or embed it, and run live polls that your audience answers with a join code, no account needed. Open PowerPoint and OpenDocument files, and export to PowerPoint, PDF, images or video.',
    features: [
      'Layouts, themes, slide masters and your workspace brand kit',
      'Transitions and animations, including Morph',
      'Live co-editing with cursors, comments and version history',
      'Presenter view with your notes and the next slide; present in WeldMeet',
      'Publish or embed a deck, and run live polls joined by code',
      'Open .pptx and .odp files; export to .pptx, PDF, PNG, JPEG and MP4',
    ],
    howItWorks: [
      {
        title: 'Create a presentation',
        description: 'Start from a theme, open a PowerPoint file, or let AI draft the slides.',
      },
      {
        title: 'Design and animate',
        description: 'Pick layouts, add your content and set transitions and animations.',
      },
      {
        title: 'Present and share',
        description: 'Present with the presenter view or in WeldMeet, and publish or embed the deck.',
      },
    ],
    version: '0.1.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2026-12-05',
    websiteUrl: WEBSITE_BASE,
    documentationUrl: `${HELP_BASE}/weldslides`,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/weldslides/1.webp', alt: 'The Cargo C3 dealer presentation open in the editor, with its slides down the side' },
      { url: '/app-store/weldslides/2.webp', alt: "Velvoort's presentations in one list, newest first" },
      { url: '/app-store/weldslides/3.webp', alt: 'A slide with a column chart of Cargo pre-orders by country' },
    ],
  },
  {
    code: 'weldsign',
    name: 'WeldSign',
    description: 'Send documents to be signed online and get them back signed, with a record of every step along the way.',
    icon: 'Signature',
    category: 'Productivity',
    path: '/weldsign',
    overview:
      'WeldSign gets your contracts, quotes and agreements signed without printing or scanning. Upload a PDF, mark where each person signs, initials or fills in a date, and send it. Signers open a personal link and sign in their browser on any device, without an account, one after the other or all at once. When everyone has signed, each person gets the signed PDF with a certificate page that records who signed, when, from where and how they were identified, and the document is filed in WeldDrive and on the CRM record it belongs to.',
    features: [
      'Signature, initials, date, name, text and checkbox fields placed on the PDF',
      'Several signers, in a fixed order or all at once, plus people who only get a copy',
      'Signing in the browser on any device, no account needed',
      'Optional email code or access code before a signer can open the document',
      'Automatic reminders and an expiry date',
      'Reusable templates with signer roles',
      'Signed PDF with a certificate of completion and a full audit trail',
      'Send from WeldDrive and WeldCRM, and file the signed PDF back there',
    ],
    howItWorks: [
      { title: 'Upload a PDF', description: 'Start a request from a file, a template, WeldDrive or a CRM record.' },
      { title: 'Place the fields', description: 'Drag signature, date and text fields onto the pages for each signer.' },
      { title: 'Send it', description: 'Signers get an email link and sign in their browser.' },
      { title: 'Get it back signed', description: 'Everyone receives the signed PDF with its certificate page.' },
    ],
    version: '0.1.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2026-10-24',
    websiteUrl: `${WEBSITE_BASE}/products/sign`,
    documentationUrl: null,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/weldsign/1.webp', alt: 'Signature requests for dealer agreements, employment contracts and supplier terms, with who has signed' },
      { url: '/app-store/weldsign/2.webp', alt: 'A dealer agreement in the request editor, with signature and date fields placed for each signer' },
      { url: '/app-store/weldsign/3.webp', alt: 'A dealer agreement halfway through signing: who has signed, who is next and what happened so far' },
    ],
  },
  {
    code: 'weldpanel',
    name: 'WeldPanel',
    description: 'See how people use your website or app, where they drop off and what they click, with session replays.',
    icon: 'ChartSpline',
    category: 'Sales & Marketing',
    path: '/weldpanel',
    overview:
      'WeldPanel shows how people use your website or web app, and lets you watch what they did. Paste one script tag and see visitors, sources and top pages; track your own events and follow them through funnels, retention and user paths. Session recordings and heatmaps show where people click, scroll, rage-click or hit an error, and every drop-off in a funnel links to the recordings behind it. Before a visitor accepts cookies WeldPanel counts anonymously and records nothing; data is stored in the EU and inputs are masked by default.',
    features: [
      'Traffic overview: visitors, sources, UTM campaigns, pages, countries and devices',
      'Custom events, funnels, retention and user paths, with breakdowns and saved dashboards',
      'User profiles for logged-in users, linked to the matching WeldCRM person',
      'Session recordings with inputs masked by default',
      'Click, scroll and area heatmaps',
      'Rage clicks, dead clicks, quick backs and JavaScript errors flagged',
      'AI summaries of a recording or of everyone who dropped out of a funnel',
      'Cookieless counting until consent, EU data storage',
    ],
    howItWorks: [
      { title: 'Add a project', description: 'One per website or app.' },
      { title: 'Paste the snippet', description: 'A script tag on your site, or the npm package in your app.' },
      { title: 'Track what matters', description: 'Pageviews and clicks are automatic; add your own events and identify logged-in users.' },
      { title: 'Watch and fix', description: 'Find the drop-off, watch the recordings behind it, and see what to change.' },
    ],
    version: '0.1.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2026-10-27',
    websiteUrl: `${WEBSITE_BASE}/products/panel`,
    documentationUrl: null,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/weldpanel/1.webp', alt: 'Visitors to velvoort.eu over the last 30 days, with the top pages, sources and countries' },
      { url: '/app-store/weldpanel/2.webp', alt: 'Who is on velvoort.eu right now: where they are, which page they are reading and on what device' },
      { url: '/app-store/weldpanel/3.webp', alt: 'The velvoort.eu checkout funnel: how many visitors go from a bike page to a paid order, step by step' },
      { url: '/app-store/weldpanel/4.webp', alt: 'Weekly retention in the dealer portal: of the dealer staff who joined each week, the share who came back to check stock' },
    ],
  },
  {
    code: 'weldinsights',
    name: 'WeldInsights',
    description: 'One dashboard with the headline numbers of every WeldSuite app you use, next to the previous period.',
    icon: 'ChartNoAxesCombined',
    category: 'Productivity',
    path: '/weldinsights',
    overview:
      'WeldInsights puts the headline numbers of your WeldSuite apps on one page: won deals in WeldCRM, mail sent in WeldMail, stock moved in WeldStash, form submissions in WeldForms, signed documents in WeldSign. Pick a range once and every app answers for it, each with its change against the previous period and a link to that app’s own Analytics page for the detail. You only see the apps you can open and whose Analytics you may read, and each number counts only the records you can already see. Not to be confused with WeldPanel: WeldPanel measures the visitors of your website or app, WeldInsights measures your own business inside WeldSuite.',
    features: [
      'The headline numbers of every installed app on one dashboard',
      'The same range presets as each app’s Analytics, with the change against the previous period',
      'A link from every section to that app’s full Analytics page',
      'Only the apps you can open and whose Analytics you may read',
      'Each app loads on its own, so a slow app never holds up the others',
      'Not for website analytics: that is WeldPanel',
    ],
    howItWorks: [
      { title: 'Install WeldInsights', description: 'Add it from the App Store; it is available on every plan.' },
      { title: 'Open the dashboard', description: 'One section per app you use, with its headline numbers.' },
      { title: 'Pick a range', description: 'Today, last 30 days, this quarter or your own dates, compared with the previous period.' },
      { title: 'Go deeper', description: 'Follow a section’s link to the app’s own Analytics page.' },
    ],
    version: '0.1.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2026-12-21',
    websiteUrl: WEBSITE_BASE,
    documentationUrl: `${HELP_BASE}/weldinsights`,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/weldinsights/1.webp', alt: 'The Velvoort Cycles dashboard: the headline numbers of WeldCRM, WeldMail and WeldStash over the last 30 days, each with its change' },
      { url: '/app-store/weldinsights/2.webp', alt: 'The dashboard for this quarter, with the range picker open and the comparison with the previous quarter' },
      { url: '/app-store/weldinsights/3.webp', alt: 'The WeldForms and WeldSign sections, each with a link to its own Analytics page' },
    ],
  },
  {
    code: 'weldboard',
    name: 'WeldBoard',
    description: 'Sketch ideas together on an online whiteboard with sticky notes, shapes and ready made templates.',
    icon: 'StickyNote',
    category: 'Productivity',
    path: '/weldboard',
    overview:
      'WeldBoard is an online whiteboard built into WeldSuite. Brainstorm with sticky notes, sketch flowcharts and mind maps, run a retrospective or plan a sprint on an infinite canvas. Everyone on a board sees each other’s cursors and edits as they happen, can follow the presenter, vote and keep time. Put WeldFlow tasks and CRM records on a board, turn sticky notes into tasks, and let AI draft a mind map or sort your ideas. A WeldFlow project’s whiteboards are WeldBoard boards too.',
    features: [
      'Infinite canvas with sticky notes, shapes, connectors, text, drawing, images and frames',
      'Live collaboration with cursors, follow mode, comments and version history',
      'Templates for retrospectives, brainstorms, flowcharts, kanban, story maps and more',
      'Present frame by frame, run votes and a shared timer',
      'WeldFlow tasks and CRM records as live cards; sticky notes into tasks',
      'Export to PNG, SVG and PDF; import Excalidraw files',
    ],
    howItWorks: [
      {
        title: 'Start a board',
        description: 'Begin from a blank canvas or one of the templates.',
      },
      {
        title: 'Think together',
        description: 'Add sticky notes, shapes and connectors, and see everyone’s changes live.',
      },
      {
        title: 'Turn ideas into work',
        description: 'Vote on the best ideas and turn sticky notes into WeldFlow tasks.',
      },
    ],
    version: '0.1.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2026-11-05',
    websiteUrl: `${WEBSITE_BASE}/products/board`,
    documentationUrl: `${HELP_BASE}/weldboard`,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/weldboard/1.webp', alt: 'The Cargo C3 launch plan on a board: four phases with sticky notes, milestone cards and arrows' },
      { url: '/app-store/weldboard/2.webp', alt: 'A retrospective board after a vote, with the most voted notes listed beside it' },
      { url: '/app-store/weldboard/3.webp', alt: "Velvoort's boards in one list, newest first" },
    ],
  },
  {
    code: 'weldmerge',
    name: 'WeldMerge',
    description: 'Follow pull requests and issues from all your git providers in one inbox, next to your own tracker.',
    icon: 'GitPullRequest',
    category: 'Productivity',
    path: '/weldmerge',
    overview:
      'WeldMerge puts the pull requests you have to review, the ones you opened and the issues assigned to you in one inbox. Connect your GitHub organisation, pick the repositories that matter and see every pull request with its checks, reviewers and review decision. Track work in teams with a board, cycles, priorities and labels, and link pull requests to issues by writing the issue key (PLAT-209) in a branch, title or description. Reviewing and merging still happen on the provider; WeldMerge shows you what needs you and where to go.',
    features: [
      'Inbox of review requests, failed checks, requested changes and assigned issues',
      'Pull request list with needs-my-review, mine, open, merged and closed views',
      'Issues with teams, board and list views, priorities, labels, cycles, sub-issues and comments',
      'Pull requests link to issues automatically from branch names, titles and descriptions',
      'GitHub connection through your existing GitHub App installation',
      'GitLab, Bitbucket and Azure DevOps are coming',
    ],
    howItWorks: [
      { title: 'Connect GitHub', description: 'Adopt your workspace GitHub App installation, or install it in one step.' },
      { title: 'Add repositories', description: 'Choose which repositories to mirror and which team they belong to.' },
      { title: 'Work from your inbox', description: 'See what needs your review and which checks failed.' },
      { title: 'Track the work', description: 'Plan issues in cycles and let pull requests move them along.' },
    ],
    version: '0.1.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2026-11-05',
    websiteUrl: `${WEBSITE_BASE}/products/merge`,
    documentationUrl: null,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/weldmerge/1.webp', alt: "Open pull requests across Velvoort's GitHub and GitLab repositories, with checks, reviews and linked issues" },
      { url: '/app-store/weldmerge/2.webp', alt: 'The Bancontact pull request opened at its changed files, with a review comment on the diff' },
      { url: '/app-store/weldmerge/3.webp', alt: 'Engineering issues for the webshop, Ride app, display firmware and dealer portal, grouped by status' },
    ],
  },
  {
    code: 'weldhr',
    name: 'WeldHR',
    description: 'Keep track of your employees, their shifts and their leave, and give everyone a My HR page of their own.',
    icon: 'UsersRound',
    category: 'Operations',
    path: '/weldhr',
    overview:
      'WeldHR is built for teams that staff people onto client accounts. Keep every employee record, onboarding and offboarding checklist, shift, attendance record, leave request, coaching session, scorecard and KPI in one place, tied to the client account each person works on. Every employee is a member of your workspace and uses My HR to clock in, request leave, file expenses and acknowledge their coaching and evaluations. Sensitive personal data is encrypted and every read of it is recorded.',
    features: [
      'Employee directory, org chart and client-account assignments with full history',
      'Onboarding and offboarding checklists with due dates, owners and employee self-service tasks',
      'Shifts, attendance with late detection, CSV import and supervisor approval',
      'Leave types, allowances, balances and an approval flow',
      'Coaching logs, weighted evaluation scorecards, KPIs and milestones',
      'My HR: self-service clock-in, leave, expenses and payslips for every employee',
      'Encrypted sensitive fields behind a separate permission, with an audit trail',
    ],
    howItWorks: [
      { title: 'Add your people', description: 'Create employees and assign them to the client accounts they work on.' },
      { title: 'Run the day-to-day', description: 'Onboard, schedule, track attendance and leave, and coach against your scorecards.' },
      { title: 'Invite your team', description: 'Add an employee and invite them in one step; they log their own hours in My HR.' },
    ],
    version: '1.0.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2026-09-23',
    websiteUrl: `${WEBSITE_BASE}/products/hr`,
    documentationUrl: `${HELP_BASE}/weldhr`,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/weldhr/1.webp', alt: "Velvoort's 46 employees with their job, department, manager and start date" },
      { url: '/app-store/weldhr/2.webp', alt: "The operations manager's record, open next to the employee list" },
      { url: '/app-store/weldhr/3.webp', alt: "One employee's leave: what is left this year, and every request with its status" },
      { url: '/app-store/weldhr/4.webp', alt: "Payroll: this month's salary run, the workshop's four-weekly pay and the payroll tax returns due" },
    ],
  },
  {
    code: 'weldreach',
    name: 'WeldReach',
    description: 'Send cold email campaigns to new prospects and handle all the replies together. Available on request.',
    icon: 'Send',
    category: 'Sales & Marketing',
    path: '/weldreach',
    overview:
      'WeldReach runs your B2B outreach: write a sequence, add prospects from a CSV, WeldCRM or WeldData, and WeldReach spreads the sending over your mailboxes within daily limits, sending windows and each prospect\'s timezone. WeldSuite has no mailbox provider at the moment, so new mailboxes cannot be added. Replies stop the sequence, land in one shared inbox with a label such as interested or out of office, and are linked to the person and company in WeldCRM. WeldReach is available on request: WeldSuite reviews each workspace before it can send.',
    features: [
      'Multi-step sequences with personalisation, preview and stop-on-reply',
      'Sending spread over mailboxes within daily limits, sending windows and prospect timezones',
      'Prospects from CSV, WeldCRM and WeldData, with suppression and opt-out handling',
      'One reply inbox with AI reply labels, linked to WeldCRM people and companies',
      'Bounce guardrails that pause a mailbox or campaign before your domains get hurt',
    ],
    howItWorks: [
      { title: 'Request access', description: 'Tell us what you will send and to whom; WeldSuite reviews the request.' },
      { title: 'Build a campaign', description: 'Write the sequence, add prospects and choose which mailboxes send it.' },
      { title: 'Work the replies', description: 'Answer interested prospects from the reply inbox and follow up in WeldCRM.' },
    ],
    version: '1.0.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2026-10-13',
    websiteUrl: null,
    documentationUrl: null,
    contactUrl: SUPPORT_EMAIL,
    requiresApproval: true,
    screenshots: [
      { url: '/app-store/weldreach/1.webp', alt: 'Outreach campaigns looking for new bike dealers across Europe, with prospects, emails sent and replies' },
      { url: '/app-store/weldreach/2.webp', alt: 'Results of a campaign to bike shops in Austria, per email in the sequence' },
      { url: '/app-store/weldreach/3.webp', alt: 'A reply from a bike shop in Graz that wants the dealer terms, labelled as interested' },
      { url: '/app-store/weldreach/4.webp', alt: 'The outreach overview: emails sent, replies, interested shops and mailbox health' },
    ],
  },
  {
    code: 'weldforms',
    name: 'WeldForms',
    description: 'Build forms and surveys, share them with a link or on your website, and send the answers to your CRM.',
    icon: 'ClipboardList',
    category: 'Productivity',
    path: '/weldforms',
    overview:
      'WeldForms builds forms and surveys that feel like a conversation, or a classic page when you prefer. Add questions, branch on answers, keep a score for quizzes and assessments, and pick a theme that matches your brand. Share the form by link or QR code, embed it on your website or email it to people with a personal link each. Answers arrive with summaries and drop-off numbers, and flow on into WeldCRM, WeldDesk and WeldFlow.',
    features: [
      'Conversational and classic layouts, chosen per form',
      'Branching logic, variables, calculations and score-based endings',
      'Themes with fonts, colours, background and logo',
      'Share by link, QR code, embed or personal email invitations with reminders',
      'Anyone, verified email or workspace members only as respondents',
      'Summaries per question, drop-off and completion insights',
      'Send answers to WeldCRM, WeldDesk and WeldFlow, or export to CSV and XLSX',
    ],
    howItWorks: [
      { title: 'Build the form', description: 'Start blank, from a template or describe it to the AI.' },
      { title: 'Add logic and style', description: 'Branch on answers, keep a score and pick a theme.' },
      { title: 'Share it', description: 'Send the link, embed it or invite people by email.' },
      { title: 'Read the results', description: 'See summaries, drop-off and every response, and route them on.' },
    ],
    version: '0.1.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '2026-11-09',
    websiteUrl: `${WEBSITE_BASE}/products/form`,
    documentationUrl: null,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/weldforms/1.webp', alt: 'The builder with the "Book a test ride" form: the questions, a live preview and the settings of the selected question' },
      { url: '/app-store/weldforms/2.webp', alt: 'The dealer application form in the dark Velvoort theme, with all questions on one page' },
      { url: '/app-store/weldforms/3.webp', alt: 'Results of the service feedback form: the recommendation score, how happy riders are with the repair and what was fixed' },
      { url: '/app-store/weldforms/4.webp', alt: 'Insights for the test ride form: views, starts, completions and activity by day' },
    ],
  },
  {
    code: 'weldagent',
    name: 'WeldAgent',
    description: 'Set up AI agents that do work for you across your workspace, and ask them anything from any page.',
    icon: 'Bot',
    category: 'Productivity',
    path: '/agents',
    overview:
      'WeldAgent is the AI layer of WeldSuite. Build agents that read and act on your CRM, helpdesk, mail and projects with the permissions you give them, or ask the general WeldAgent from the side panel on any page.',
    features: [
      'Workspace agents with their own instructions, tools and permissions',
      'Side-panel chat available on every page',
      'Usage metered against the workspace credit wallet',
    ],
    howItWorks: [
      { title: 'Open WeldAgent', description: 'Use the WeldAgent icon in the sidebar or the side panel on any page.' },
      { title: 'Create an agent', description: 'Give it instructions and choose which apps it may use.' },
      { title: 'Put it to work', description: 'Chat with it, or let it act on events in your workspace.' },
    ],
    version: '1.0.0',
    provider: 'WeldSuite',
    verified: true,
    releasedAt: '',
    websiteUrl: `${WEBSITE_BASE}/products/agent`,
    documentationUrl: null,
    contactUrl: SUPPORT_EMAIL,
    screenshots: [
      { url: '/app-store/weldagent/1.webp', alt: "Velvoort's workspace agents: service, dealer sales, invoices, warranty and stock" },
      { url: '/app-store/weldagent/2.webp', alt: 'The service assistant finds a pattern in E30 tickets, shows it in a chart and drafts the replies' },
      { url: '/app-store/weldagent/3.webp', alt: "The service assistant's instructions, written in plain language" },
    ],
  },
];

/** The listing of `code`, if the store lists it. */
export function appStoreListing(code: string): AppStoreListing | undefined {
  return APP_STORE.find((app) => app.code === code);
}
