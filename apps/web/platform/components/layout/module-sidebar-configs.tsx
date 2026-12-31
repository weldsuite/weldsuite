import type { ComponentType } from 'react';
import type { LucideIcon } from 'lucide-react';
import { stashMenuSection, type StashMenuSection } from '@/app/weldstash/assistant/sections';
import {
  Inbox,
  ListChecks,
  MessageCircleQuestion,
  Upload,
  ListTree,
  Radio,
  BarChart3,
  MonitorPlay,
  Users,
  BookOpen,
  Globe,
  Briefcase,
  FolderOpen,
  Server,
  Plus,
  SquareArrowOutUpRight,
  Zap,
  Workflow,
  History,
  SquareCheck,
  User,
  Phone,
  Video,
  StickyNote,
  Headphones,
  MessagesSquare,
  Star,
  Bot,
  CalendarDays,
  Calendar,
  HardDrive,
  Clock,
  Hourglass,
  Images,
  MonitorSmartphone,
  BookImage,
  Heart,
  Trash2,
  CloudUpload,
  Share,
  Share2,
  Mail,
  Calculator,
  FileText,
  Receipt,
  BookCheck,
  Building,
  Building2,
  Landmark,
  CreditCard,
  FileSearch,
  FileInput,
  RefreshCw,
  ArrowLeftRight,
  LayoutDashboard,
  ShoppingBag,
  Store,
  Wand2,
  Truck,
  Sparkles,
  Database,
  Search,
  Megaphone,
  Link2,
  CircleCheck,
  Package,
  Warehouse,
  Waypoints,
  Boxes,
  ClipboardList,
  KeyRound,
  LockKeyhole,
  Vault,
  HeartPulse,
  UsersRound,
  CalendarCheck,
  Plane,
  ClipboardCheck,
  UserRound,
  Percent,
  ShieldAlert,
  ShieldCheck,
  Radar,
  CalendarClock,
  BellRing,
  Banknote,
  Wallet,
  FileSpreadsheet,
  CalendarRange,
  Palmtree,
  Trophy,
  Newspaper,
  ChevronLeft,
  Send,
  Rocket,
  Contact,
  Mailbox,
  ReceiptText,
  TextAlignStart,
  SquareChartGantt,
  HandCoins,
  WalletCards,
  MessageSquareText,
  Signature,
  PenLine,
  FilePen,
  CircleX,
  LayoutTemplate,
  Presentation,
  UserX,
  ChartSpline,
  GitPullRequest,
  Flame,
  MousePointerClick,
  CircleDot,
  Repeat,
  Network,
  Gauge,
  Bug,
  ScrollText,
  ChartNoAxesCombined,
  Sun,
  CheckCheck,
  ShoppingCart,
  CheckCircle2,
} from 'lucide-react';
import type { MenuGroupProps, AppLogo } from '@/components/app-sidebar-layout';
import type { OfficeAppKey } from '@/components/office-home/office-app';
import { homePath, sharedPath, templatesPath } from '@/components/office-home/paths';
import { HR_DASHBOARD_PERMISSIONS, MY_HR_GROUP_KEY, MY_HR_PATHS } from '@/app/weldhr/access';
import type { TranslationsType } from '@/lib/i18n/types';
import { getAppLogoConfig } from '@/lib/apps/app-registry';
import { isFeatureAvailable } from '@/lib/edition';


export interface ModuleSidebarConfig {
  appName: string;
  appIcon: LucideIcon | ComponentType<{ className?: string }>;
  appLogo?: AppLogo;
  getMenuItems: (t: TranslationsType) => MenuGroupProps[];
}

/** The menu of an office app: its files, what others shared, and its templates. WeldDrive's folders join it in `useOfficeSidebarItems`. */
function officeMenu(t: TranslationsType, app: OfficeAppKey, files: { title: string; icon: LucideIcon; permission: string }): MenuGroupProps['items'] {
  const { sharedWithMe, templates } = t.navigation.moduleSidebar.office;
  return [
    { ...files, href: homePath(app) },
    { title: sharedWithMe, href: sharedPath(app), icon: Users, permission: 'files:read' },
    { title: templates, href: templatesPath(app), icon: LayoutTemplate, permission: files.permission },
  ];
}

export const MODULE_CONFIGS: Record<string, ModuleSidebarConfig> = {
  weldcrm: {
    appName: 'WeldCRM',
    appIcon: Users,
    appLogo: getAppLogoConfig('weldcrm'),
    getMenuItems: (t) => [
      {
        group: t.navigation.moduleSidebar.groups.general,
        items: [
          // No permission: "My Tasks" shows the current user's own tasks — always visible
          { title: t.navigation.moduleSidebar.weldcrm.myTasks, href: '/weldcrm', icon: SquareCheck },
          // What happened around customers, with a next step; the badge comes from use-crm-sidebar-items.
          { title: t.navigation.moduleSidebar.weldcrm.inbox, href: '/weldcrm/inbox', icon: Inbox, permission: 'people:read' },
          // Companies + People are the new identity surfaces (Companies/People refactor).
          // Legacy /weldcrm/customers and /weldcrm/contacts URLs redirect here.
          // Gated on what their pages and the API ask for: companies:read and people:read.
          { title: t.navigation.moduleSidebar.weldcrm.companies, href: '/weldcrm/companies', icon: Building, permission: 'companies:read' },
          { title: t.navigation.moduleSidebar.weldcrm.people, href: '/weldcrm/people', icon: User, permission: 'people:read' },
          // Notes are CRM-scoped notes attached to contacts/customers — gated on contacts:read
          // (no dedicated `notes` permission object; notes are read via the contacts API surface)
          { title: t.navigation.moduleSidebar.weldcrm.notes, href: '/weldcrm/notes', icon: StickyNote, permission: 'contacts:read' },
          // Sequences are drip-campaign sequences targeting contacts — backend gates them on contacts:*
          { title: t.navigation.moduleSidebar.weldcrm.sequences, href: '/weldcrm/sequences', icon: Workflow, permission: 'contacts:read' },
          // The Analytics overview (ADR EVT-023): its own permission, which counts only the records the member's lists show.
          { title: t.navigation.moduleSidebar.weldcrm.analytics, href: '/weldcrm/analytics', icon: BarChart3, permission: 'weldcrm:analytics:read' },
        ],
      },
    ],
  },
  weldads: {
    appName: 'WeldAds',
    appIcon: Megaphone,
    appLogo: getAppLogoConfig('weldads'),
    getMenuItems: (t) => [
      {
        group: t.navigation.moduleSidebar.groups.general,
        items: [
          { title: t.navigation.moduleSidebar.weldads.overview, href: '/weldads', icon: LayoutDashboard },
          { title: t.navigation.moduleSidebar.weldads.campaigns, href: '/weldads/campaigns', icon: Megaphone, permission: 'ad_campaigns:read' },
          { title: t.navigation.moduleSidebar.weldads.accounts, href: '/weldads/accounts', icon: Link2, permission: 'ad_accounts:read' },
          { title: t.navigation.moduleSidebar.weldads.analytics, href: '/weldads/analytics', icon: BarChart3, permission: 'weldads:analytics:read' },
        ],
      },
    ],
  },
  // WeldCommerce opens on what needs a person ("AI first"). Categories are a tab
  // of Products and keep their URL, so the highlight follows the area.
  weldcommerce: {
    appName: 'WeldCommerce',
    appIcon: ShoppingBag,
    appLogo: getAppLogoConfig('weldcommerce'),
    getMenuItems: (t) => {
      const copy = t.navigation.moduleSidebar.weldcommerce;
      const menu = t.weldcommerceAssistant.menu;
      // The help screenshots mount the app under `/preview`.
      const path = window.location.pathname.replace(/^\/preview(?=\/)/, '');
      const under = (...prefixes: string[]) => prefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
      return [
        {
          group: t.navigation.moduleSidebar.groups.general,
          items: [
            { title: menu.today, href: '/weldcommerce', icon: LayoutDashboard, isActive: path === '/weldcommerce' || path === '/weldcommerce/' },
            { title: copy.orders, href: '/weldcommerce/orders', icon: ClipboardList, permission: 'orders:read' },
            {
              title: copy.products,
              href: '/weldcommerce/products',
              icon: Package,
              permission: 'products:read',
              isActive: under('/weldcommerce/products', '/weldcommerce/categories'),
            },
            { title: menu.offers, href: '/weldcommerce/discounts', icon: Percent, permission: 'discounts:read' },
            { title: copy.onlineStore, href: '/weldcommerce/online-store', icon: Store, permission: 'websites:read' },
            {
              title: copy.analytics,
              href: '/weldcommerce/analytics',
              icon: BarChart3,
              permission: 'weldcommerce:analytics:read',
              isActive: under('/weldcommerce/analytics', '/weldcommerce/figures'),
            },
          ],
        },
        {
          group: 'WeldAgent',
          items: [{ title: menu.done, href: '/weldcommerce/done', icon: CheckCircle2, permission: 'orders:read' }],
        },
      ];
    },
  },
  weldstash: {
    appName: 'WeldStash',
    appIcon: Warehouse,
    appLogo: getAppLogoConfig('weldstash'),
    // The app opens on what needs a person ("AI first"). The record screens
    // (products, suppliers, purchase orders, …) are tabs inside these areas
    // and keep their URLs, so the highlight follows the area they belong to.
    getMenuItems: (t) => {
      const menu = t.weldstashAssistant.menu;
      const section = stashMenuSection(window.location.pathname);
      const item = (id: StashMenuSection, title: string, href: string, icon: LucideIcon, permission?: string) => ({
        title,
        href,
        icon,
        permission,
        isActive: section === id,
      });
      return [
        {
          group: t.navigation.moduleSidebar.groups.general,
          items: [
            item('today', menu.today, '/weldstash', Sun),
            item('shipping', menu.shipping, '/weldstash/shipping', Truck, 'picklists:read'),
            item('stock', menu.stock, '/weldstash/stock', Boxes, 'inventory:read'),
            item('buying', menu.buying, '/weldstash/buying', ShoppingCart, 'purchase_orders:read'),
            item('warehouse', menu.warehouse, '/weldstash/warehouse', Warehouse, 'warehouses:read'),
            item('analytics', menu.analytics, '/weldstash/analytics', BarChart3, 'weldstash:analytics:read'),
          ],
        },
        {
          group: menu.agentGroup,
          items: [
            item('questions', menu.questions, '/weldstash/questions', MessageCircleQuestion, 'inventory:read'),
            item('done', menu.done, '/weldstash/done', CheckCheck, 'inventory:read'),
          ],
        },
      ];
    },
  },
  welddata: {
    appName: 'WeldData',
    appIcon: Database,
    appLogo: getAppLogoConfig('welddata'),
    getMenuItems: (t) => [
      {
        group: t.navigation.moduleSidebar.groups.general,
        items: [
          { title: t.navigation.moduleSidebar.welddata.findLeads, href: '/welddata', icon: Search, permission: 'prospects:read' },
          { title: t.navigation.moduleSidebar.welddata.analytics, href: '/welddata/analytics', icon: BarChart3, permission: 'welddata:analytics:read' },
        ],
      },
    ],
  },
  weldpass: {
    appName: 'WeldPass',
    appIcon: KeyRound,
    appLogo: getAppLogoConfig('weldpass'),
    getMenuItems: (t) => [
      {
        group: t.navigation.moduleSidebar.groups.general,
        items: [
          { title: t.navigation.moduleSidebar.weldpass.passwords, href: '/weldpass', icon: LockKeyhole, permission: 'passwords:use' },
          { title: t.navigation.moduleSidebar.weldpass.vaults, href: '/weldpass/vaults', icon: Vault, permission: 'passwords:use' },
          { title: t.navigation.moduleSidebar.weldpass.passwordHealth, href: '/weldpass/health', icon: HeartPulse, permission: 'passwords:use' },
          { title: t.navigation.moduleSidebar.weldpass.projects, href: '/weldpass/projects', icon: KeyRound, permission: 'secrets:read' },
        ],
      },
    ],
  },
  weldsheets: {
    appName: 'WeldSheets',
    appIcon: FileSpreadsheet,
    appLogo: getAppLogoConfig('weldsheets'),
    getMenuItems: (t) => [
      {
        group: t.navigation.moduleSidebar.groups.general,
        items: officeMenu(t, 'weldsheets', { title: t.navigation.moduleSidebar.weldsheets.spreadsheets, icon: FileSpreadsheet, permission: 'sheets:read' }),
      },
    ],
  },
  weldsign: {
    appName: 'WeldSign',
    appIcon: Signature,
    appLogo: getAppLogoConfig('weldsign'),
    getMenuItems: (t) => [
      {
        group: t.navigation.moduleSidebar.weldsign.envelopes,
        items: [
          { title: t.navigation.moduleSidebar.weldsign.allRequests, href: '/weldsign', icon: Signature, permission: 'sign_envelopes:read' },
          { title: t.navigation.moduleSidebar.weldsign.actionRequired, href: '/weldsign/action-required', icon: PenLine, permission: 'sign_envelopes:read' },
          { title: t.navigation.moduleSidebar.weldsign.drafts, href: '/weldsign/drafts', icon: FilePen, permission: 'sign_envelopes:read' },
          { title: t.navigation.moduleSidebar.weldsign.inProgress, href: '/weldsign/in-progress', icon: Hourglass, permission: 'sign_envelopes:read' },
          { title: t.navigation.moduleSidebar.weldsign.completed, href: '/weldsign/completed', icon: CircleCheck, permission: 'sign_envelopes:read' },
          { title: t.navigation.moduleSidebar.weldsign.closed, href: '/weldsign/closed', icon: CircleX, permission: 'sign_envelopes:read' },
        ],
      },
      {
        group: t.navigation.moduleSidebar.groups.general,
        items: [
          { title: t.navigation.moduleSidebar.weldsign.templates, href: '/weldsign/templates', icon: LayoutTemplate, permission: 'sign_templates:read' },
          { title: t.navigation.moduleSidebar.weldsign.analytics, href: '/weldsign/analytics', icon: BarChart3, permission: 'weldsign:analytics:read' },
        ],
      },
    ],
  },
  // WeldPanel (product analytics and session recordings). The analysis pages
  // need the install's analytics store (`panel-analytics`, its panel bucket):
  // without it the sidebar lists just the projects (and their install page).
  // Users, Recordings, Heatmaps and
  // Frustration are separate pages gated on their own permissions
  // (weldsuite-documentation/plans/weldpanel.md, "Permissions").
  weldpanel: {
    appName: 'WeldPanel',
    appIcon: ChartSpline,
    appLogo: getAppLogoConfig('weldpanel'),
    getMenuItems: (t) => {
      const nav = t.navigation.moduleSidebar.weldpanel;
      const projects = { title: nav.projects, href: '/weldpanel/projects', icon: Globe, permission: 'panel_projects:read' };
      if (!isFeatureAvailable('panel-analytics')) return [{ group: t.navigation.moduleSidebar.groups.general, items: [projects] }];
      return [
        {
          group: nav.groups.analyse,
          items: [
            { title: nav.overview, href: '/weldpanel', icon: ChartSpline, permission: 'panel_projects:read' },
            // Insights, Funnels, Retention, Flows, Stickiness, Lifecycle, Impact and Signal are built
            // from Reports (New report), which stays selected while one is open (UnifiedModuleSidebar).
            { title: nav.reports, href: '/weldpanel/reports', icon: BarChart3, permission: 'panel_reports:read' },
            { title: nav.dashboards, href: '/weldpanel/dashboards', icon: LayoutDashboard, permission: 'panel_reports:read' },
            { title: nav.metricTrees, href: '/weldpanel/metric-trees', icon: Network, permission: 'panel_reports:read' },
            { title: nav.performance, href: '/weldpanel/performance', icon: Gauge, permission: 'panel_reports:read' },
          ],
        },
        {
          group: nav.groups.behaviour,
          items: [
            { title: nav.live, href: '/weldpanel/live', icon: Radio, permission: 'panel_reports:read' },
            // Names people, so it also needs the profiles permission (the API asks for both).
            { title: nav.events, href: '/weldpanel/events', icon: ListTree, permission: 'panel_people:read' },
            { title: nav.bots, href: '/weldpanel/bots', icon: Bot, permission: 'panel_people:read' },
            { title: nav.users, href: '/weldpanel/users', icon: Users, permission: 'panel_people:read' },
            { title: nav.groupProfiles, href: '/weldpanel/groups', icon: Building2, permission: 'panel_people:read' },
            { title: nav.recordings, href: '/weldpanel/recordings', icon: MonitorPlay, permission: 'panel_recordings:read' },
            { title: nav.heatmaps, href: '/weldpanel/heatmaps', icon: Flame, permission: 'panel_reports:read' },
            { title: nav.frustration, href: '/weldpanel/frustration', icon: MousePointerClick, permission: 'panel_reports:read' },
          ],
        },
        {
          group: nav.groups.saved,
          items: [
            { title: nav.cohorts, href: '/weldpanel/cohorts', icon: UsersRound, permission: 'panel_reports:read' },
            { title: nav.alerts, href: '/weldpanel/alerts', icon: BellRing, permission: 'panel_reports:read' },
            { title: nav.subscriptions, href: '/weldpanel/subscriptions', icon: CalendarClock, permission: 'panel_reports:read' },
          ],
        },
        {
          group: nav.groups.setup,
          items: [
            projects,
            { title: nav.lexicon, href: '/weldpanel/lexicon', icon: BookOpen, permission: 'panel_reports:read' },
            { title: nav.data, href: '/weldpanel/data', icon: Database, permission: 'panel_reports:read' },
          ],
        },
      ];
    },
  },
  // WeldMerge (pull requests and issues across git providers). Teams are picked
  // on the Issues page; the sidebar is a static list per module.
  //
  // No module menu has a settings item: an app's settings live only in
  // workspace Settings (`/settings/apps/{appCode}`, listed by
  // useSettingsSidebarItems). See AGENTS.md, "App settings live in Settings".
  weldmerge: {
    appName: 'WeldMerge',
    appIcon: GitPullRequest,
    appLogo: getAppLogoConfig('weldmerge'),
    getMenuItems: (t) => [
      {
        group: t.navigation.moduleSidebar.groups.general,
        items: [
          { title: t.navigation.moduleSidebar.weldmerge.inbox, href: '/weldmerge', icon: Inbox, permission: 'merge_pull_requests:read' },
          { title: t.navigation.moduleSidebar.weldmerge.pullRequests, href: '/weldmerge/pull-requests', icon: GitPullRequest, permission: 'merge_pull_requests:read' },
          { title: t.navigation.moduleSidebar.weldmerge.issues, href: '/weldmerge/issues', icon: CircleDot, permission: 'merge_issues:read' },
          { title: t.navigation.moduleSidebar.weldmerge.cycles, href: '/weldmerge/cycles', icon: Repeat, permission: 'merge_issues:read' },
          { title: t.navigation.moduleSidebar.weldmerge.releases, href: '/weldmerge/releases', icon: Rocket, permission: 'merge_releases:read' },
          // Hidden until the weldmerge-security flag is on (see useWeldmergeSidebarItems).
          { title: t.navigation.moduleSidebar.weldmerge.security, href: '/weldmerge/security', icon: ShieldAlert, permission: 'merge_security:read' },
          { title: t.navigation.moduleSidebar.weldmerge.analytics, href: '/weldmerge/analytics', icon: BarChart3, permission: 'weldmerge:analytics:read' },
        ],
      },
    ],
  },
  // WeldForms. Folders are a filter on the home page, so the sidebar is static.
  weldforms: {
    appName: 'WeldForms',
    appIcon: ClipboardList,
    appLogo: getAppLogoConfig('weldforms'),
    getMenuItems: (t) => [
      {
        group: t.navigation.moduleSidebar.groups.general,
        items: [
          { title: t.navigation.moduleSidebar.weldforms.forms, href: '/weldforms', icon: ClipboardList, permission: 'forms:read' },
          { title: t.navigation.moduleSidebar.weldforms.analytics, href: '/weldforms/analytics', icon: BarChart3, permission: 'weldforms:analytics:read' },
        ],
      },
    ],
  },
  // WeldInsights: its saved reports join the menu in `useWeldinsightsSidebarItems`.
  weldinsights: {
    appName: 'WeldInsights',
    appIcon: ChartNoAxesCombined,
    appLogo: getAppLogoConfig('weldinsights'),
    getMenuItems: (t) => [
      {
        group: t.navigation.moduleSidebar.groups.general,
        items: [
          { title: t.navigation.moduleSidebar.weldinsights.reports, href: '/weldinsights', icon: BarChart3, permission: 'weldinsights:dashboards:read' },
          { title: t.navigation.moduleSidebar.weldinsights.overview, href: '/weldinsights/overview', icon: LayoutDashboard, permission: 'weldinsights:dashboards:read' },
        ],
      },
    ],
  },
  welddocs: {
    appName: 'WeldDocs',
    appIcon: FileText,
    appLogo: getAppLogoConfig('welddocs'),
    getMenuItems: (t) => [
      {
        group: t.navigation.moduleSidebar.groups.general,
        items: officeMenu(t, 'welddocs', { title: t.navigation.moduleSidebar.welddocs.documents, icon: FileText, permission: 'docs:read' }),
      },
    ],
  },
  weldboard: {
    appName: 'WeldBoard',
    appIcon: StickyNote,
    appLogo: getAppLogoConfig('weldboard'),
    getMenuItems: (t) => [
      {
        group: t.navigation.moduleSidebar.groups.general,
        items: officeMenu(t, 'weldboard', { title: t.navigation.moduleSidebar.weldboard.boards, icon: StickyNote, permission: 'boards:read' }),
      },
    ],
  },
  weldslides: {
    appName: 'WeldSlides',
    appIcon: Presentation,
    appLogo: getAppLogoConfig('weldslides'),
    getMenuItems: (t) => [
      {
        group: t.navigation.moduleSidebar.groups.general,
        items: [{ title: t.navigation.moduleSidebar.weldslides.presentations, href: '/weldslides', icon: Presentation, permission: 'presentations:read' }],
      },
    ],
  },
  weldphotos: {
    appName: 'WeldPhotos',
    appIcon: Images,
    appLogo: getAppLogoConfig('weldphotos'),
    getMenuItems: (t) => [
      {
        group: t.navigation.moduleSidebar.groups.general,
        items: [
          { title: t.navigation.moduleSidebar.weldphotos.photos, href: '/weldphotos', icon: Images, permission: 'photos:read' },
          { title: t.navigation.moduleSidebar.weldphotos.albums, href: '/weldphotos/albums', icon: BookImage, permission: 'photos:read' },
          { title: t.navigation.moduleSidebar.weldphotos.favorites, href: '/weldphotos/favorites', icon: Heart, permission: 'photos:read' },
          { title: t.navigation.moduleSidebar.weldphotos.trash, href: '/weldphotos/trash', icon: Trash2, permission: 'photos:delete' },
        ],
      },
    ],
  },
  // WeldVPN: everyone's own offices and devices, then what vpn:manage runs.
  weldvpn: {
    appName: 'WeldVPN',
    appIcon: Waypoints,
    appLogo: getAppLogoConfig('weldvpn'),
    getMenuItems: (t) => [
      {
        group: t.navigation.moduleSidebar.groups.general,
        items: [
          { title: t.navigation.moduleSidebar.weldvpn.mine, href: '/weldvpn', icon: Waypoints, permission: 'vpn:read' },
          { title: t.navigation.moduleSidebar.weldvpn.offices, href: '/weldvpn/offices', icon: Building2, permission: 'vpn:manage' },
          { title: t.navigation.moduleSidebar.weldvpn.devices, href: '/weldvpn/devices', icon: MonitorSmartphone, permission: 'vpn:manage' },
        ],
      },
    ],
  },
  // WeldReach (cold email outreach, on request only). Section pages are built
  // by the campaign/prospect/inbox pages and the mailbox page; each is gated on
  // its own object so a VIEWER only sees what they can read. Its settings live
  // in workspace Settings (Settings → Apps → WeldReach).
  weldreach: {
    appName: 'WeldReach',
    appIcon: Send,
    appLogo: getAppLogoConfig('weldreach'),
    getMenuItems: (t) => [
      {
        group: t.navigation.moduleSidebar.groups.general,
        items: [
          { title: t.reach.nav.overview, href: '/weldreach', icon: LayoutDashboard },
          { title: t.reach.nav.campaigns, href: '/weldreach/campaigns', icon: Rocket, permission: 'reach_campaigns:read' },
          { title: t.reach.nav.prospects, href: '/weldreach/prospects', icon: Contact, permission: 'reach_prospects:read' },
          { title: t.reach.nav.inbox, href: '/weldreach/inbox', icon: Inbox, permission: 'reach_inbox:read' },
          { title: t.reach.nav.mailboxes, href: '/weldreach/mailboxes', icon: Mailbox, permission: 'reach_mailboxes:read' },
          { title: t.reach.nav.analytics, href: '/weldreach/analytics', icon: BarChart3, permission: 'weldreach:analytics:read' },
        ],
      },
    ],
  },
  // WeldBound (email marketing to people who opted in). Each section is gated on
  // the object it reads. Its settings live in workspace Settings (Settings → Apps → WeldBound).
  weldbound: {
    appName: 'WeldBound',
    appIcon: Newspaper,
    appLogo: getAppLogoConfig('weldbound'),
    getMenuItems: (t) => [
      {
        group: t.navigation.moduleSidebar.groups.general,
        items: [
          { title: t.navigation.moduleSidebar.weldbound.overview, href: '/weldbound', icon: LayoutDashboard, permission: 'bound_campaigns:read' },
          { title: t.navigation.moduleSidebar.weldbound.campaigns, href: '/weldbound/campaigns', icon: Send, permission: 'bound_campaigns:read' },
          { title: t.navigation.moduleSidebar.weldbound.contacts, href: '/weldbound/contacts', icon: Contact, permission: 'bound_contacts:read' },
          { title: t.navigation.moduleSidebar.weldbound.imports, href: '/weldbound/imports', icon: Upload, permission: 'bound_contacts:read' },
          { title: t.navigation.moduleSidebar.weldbound.templates, href: '/weldbound/templates', icon: LayoutTemplate, permission: 'bound_templates:read' },
        ],
      },
    ],
  },
  weldhr: {
    appName: 'WeldHR',
    appIcon: UsersRound,
    appLogo: getAppLogoConfig('weldhr'),
    // My HR (the member's own record) on top, then the HR team's view of everyone.
    // An employee only has `employees:self`, so every group below My HR drops out.
    // `useWeldhrSidebarItems` makes My HR collapsible and hides it for members
    // without an employee record.
    getMenuItems: (t) => [
      {
        group: t.navigation.moduleSidebar.weldhr.groups.myHr,
        groupKey: MY_HR_GROUP_KEY,
        items: [
          { title: t.navigation.moduleSidebar.weldhr.me.overview, href: MY_HR_PATHS.overview, icon: UserRound, permission: 'employees:self' },
          { title: t.navigation.moduleSidebar.weldhr.me.timeOff, href: MY_HR_PATHS.timeOff, icon: Palmtree, permission: 'employees:self' },
          { title: t.navigation.moduleSidebar.weldhr.me.expenses, href: MY_HR_PATHS.expenses, icon: Wallet, permission: 'employees:self' },
          { title: t.navigation.moduleSidebar.weldhr.me.schedule, href: MY_HR_PATHS.schedule, icon: CalendarRange, permission: 'employees:self' },
          // Only once the member is on payroll (see useWeldhrSidebarItems).
          { title: t.navigation.moduleSidebar.weldhr.me.payroll, href: MY_HR_PATHS.payroll, icon: FileText, permission: 'employees:self' },
          { title: t.navigation.moduleSidebar.weldhr.me.tasks, href: MY_HR_PATHS.tasks, icon: SquareCheck, permission: 'employees:self' },
          { title: t.navigation.moduleSidebar.weldhr.me.reviews, href: MY_HR_PATHS.reviews, icon: Trophy, permission: 'employees:self' },
          { title: t.navigation.moduleSidebar.weldhr.me.announcements, href: MY_HR_PATHS.announcements, icon: Newspaper, permission: 'employees:self' },
        ],
      },
      {
        group: t.navigation.moduleSidebar.weldhr.groups.team,
        items: [
          { title: t.navigation.moduleSidebar.weldhr.dashboard, href: '/weldhr', icon: LayoutDashboard, permission: HR_DASHBOARD_PERMISSIONS },
          { title: t.navigation.moduleSidebar.weldhr.employees, href: '/weldhr/employees', icon: User, permission: 'employees:read' },
          { title: t.navigation.moduleSidebar.weldhr.announcements, href: '/weldhr/announcements', icon: Newspaper, permission: 'announcements:read' },
          { title: t.navigation.moduleSidebar.weldhr.analytics, href: '/weldhr/analytics', icon: BarChart3, permission: 'weldhr:analytics:read' },
        ],
      },
      {
        group: t.navigation.moduleSidebar.weldhr.groups.time,
        items: [
          { title: t.navigation.moduleSidebar.weldhr.attendance, href: '/weldhr/attendance', icon: CalendarCheck, permission: 'attendance:read' },
          { title: t.navigation.moduleSidebar.weldhr.absenteeism, href: '/weldhr/absenteeism', icon: HeartPulse, permission: 'absences:read' },
          { title: t.navigation.moduleSidebar.weldhr.leave, href: '/weldhr/leave', icon: Plane, permission: 'leave:read' },
        ],
      },
      {
        group: t.navigation.moduleSidebar.weldhr.groups.expenses,
        items: [
          { title: t.navigation.moduleSidebar.weldhr.declarations, href: '/weldhr/declarations', icon: Receipt, permission: 'declarations:read' },
        ],
      },
      {
        group: t.navigation.moduleSidebar.weldhr.groups.payroll,
        items: [
          { title: t.navigation.moduleSidebar.weldhr.payroll, href: '/weldhr/payroll', icon: Banknote, permission: 'payroll:read' },
          { title: t.navigation.moduleSidebar.weldhr.payRuns, href: '/weldhr/payroll/runs', icon: CalendarClock, permission: 'payroll:read' },
          { title: t.navigation.moduleSidebar.weldhr.payrollEmployees, href: '/weldhr/payroll/employees', icon: Users, permission: 'payroll:read' },
          { title: t.navigation.moduleSidebar.weldhr.filings, href: '/weldhr/payroll/filings', icon: FileSpreadsheet, permission: 'payroll:read' },
        ],
      },
    ],
  },
  weldhost: {
    appName: 'WeldHost',
    appIcon: Server,
    appLogo: getAppLogoConfig('weldhost'),
    getMenuItems: (t) => [
      {
        group: t.navigation.moduleSidebar.groups.domains,
        items: [
          { title: t.navigation.moduleSidebar.weldhost.myDomains, href: '/weldhost/domains', icon: Globe },
          // Buying a domain is a Stripe checkout, which some editions lack.
          ...(isFeatureAvailable('domain-purchase')
            ? [{ title: t.navigation.moduleSidebar.weldhost.registerDomain, href: '/weldhost/domains/register', icon: Plus }]
            : []),
          { title: t.navigation.moduleSidebar.weldhost.externalDomains, href: '/weldhost/domains/external', icon: SquareArrowOutUpRight },
        ],
      },
    ],
  },
  weldconnect: {
    appName: 'WeldConnect',
    appIcon: Zap,
    appLogo: getAppLogoConfig('weldconnect'),
    getMenuItems: () => [],
  },
  welddesk: {
    appName: 'WeldDesk',
    appIcon: Headphones,
    appLogo: getAppLogoConfig('welddesk'),
    // Everyday work only. The configuration pages (channels, voice agents,
    // ticket types, assignment) live in Settings → Apps → WeldDesk, and only
    // there (see AGENTS.md). The inbox views share a path, so
    // `useWelddeskSidebarItems` marks the active one.
    getMenuItems: (t) => [
      {
        group: t.navigation.moduleSidebar.welddesk.groups.inbox,
        items: [
          { title: t.navigation.moduleSidebar.welddesk.allOpen, href: '/welddesk/inbox', icon: Inbox },
          { title: t.navigation.moduleSidebar.welddesk.assignedToMe, href: '/welddesk/inbox?assignee=mine', icon: User },
          { title: t.navigation.moduleSidebar.welddesk.unassigned, href: '/welddesk/inbox?assignee=unassigned', icon: UserX },
          { title: t.navigation.moduleSidebar.welddesk.problems, href: '/welddesk/problems', icon: Bug, permission: 'problems:read' },
          { title: t.navigation.moduleSidebar.welddesk.approvals, href: '/welddesk/approvals', icon: ClipboardCheck, permission: 'conversations:read' },
        ],
      },
      {
        group: t.navigation.moduleSidebar.welddesk.groups.channels,
        items: [
          { title: t.navigation.moduleSidebar.welddesk.chat, href: '/welddesk/inbox/chat', icon: MessagesSquare },
          { title: t.navigation.moduleSidebar.welddesk.email, href: '/welddesk/inbox/email', icon: Mail },
          { title: t.navigation.moduleSidebar.welddesk.phone, href: '/welddesk/inbox/phone', icon: Phone },
        ],
      },
      {
        group: t.navigation.moduleSidebar.welddesk.groups.knowledge,
        items: [
          { title: t.navigation.moduleSidebar.welddesk.articles, href: '/welddesk/help-center/articles', icon: FileText },
          { title: t.navigation.moduleSidebar.welddesk.savedReplies, href: '/welddesk/saved-replies', icon: MessageSquareText },
          { title: t.helpdesk.announcementsAdmin.navTitle, href: '/welddesk/help-center/announcements', icon: Megaphone },
        ],
      },
      {
        // Read from the live inbox (ADR DESK-011); the report routes require settings:read.
        group: t.navigation.moduleSidebar.welddesk.groups.reports,
        items: [
          { title: t.navigation.moduleSidebar.welddesk.reportsOverview, href: '/welddesk/reports', icon: LayoutDashboard, permission: 'settings:read' },
          // The wallboard is for the whole team: conversations:read, not settings:read.
          { title: t.navigation.moduleSidebar.welddesk.wallboard, href: '/welddesk/reports/wallboard', icon: MonitorPlay, permission: 'conversations:read' },
          { title: t.navigation.moduleSidebar.welddesk.phoneReport, href: '/welddesk/reports/phone', icon: Phone, permission: 'settings:read' },
          { title: t.navigation.moduleSidebar.welddesk.customReports, href: '/welddesk/reports/custom', icon: BarChart3, permission: 'settings:read' },
          { title: t.navigation.moduleSidebar.welddesk.reportSchedules, href: '/welddesk/reports/schedules', icon: CalendarClock, permission: 'settings:read' },
        ],
      },
    ],
  },
  weldmail: {
    appName: 'WeldMail',
    appIcon: Mail,
    appLogo: getAppLogoConfig('weldmail'),
    getMenuItems: () => [],
  },
  weldflow: {
    appName: 'WeldFlow',
    appIcon: Briefcase,
    appLogo: getAppLogoConfig('weldflow'),
    getMenuItems: () => [],
  },
  weldcalendar: {
    appName: 'WeldCalendar',
    appIcon: CalendarDays,
    appLogo: getAppLogoConfig('weldcalendar'),
    getMenuItems: () => [],
  },
  weldmeet: {
    appName: 'WeldMeet',
    appIcon: Video,
    appLogo: getAppLogoConfig('weldmeet'),
    getMenuItems: (t) => [
      {
        group: t.navigation.moduleSidebar.groups.general,
        items: [
          { title: t.navigation.moduleSidebar.weldmeet.newMeeting, href: '/weldmeet', icon: Plus },
          { title: t.navigation.moduleSidebar.weldmeet.upcoming, href: '/weldmeet/upcoming', icon: Calendar },
          { title: t.navigation.moduleSidebar.weldmeet.history, href: '/weldmeet/history', icon: History },
          { title: t.navigation.moduleSidebar.weldmeet.people, href: '/weldmeet/people', icon: User },
          { title: t.navigation.moduleSidebar.weldmeet.analytics, href: '/weldmeet/analytics', icon: BarChart3, permission: 'weldmeet:analytics:read' },
        ],
      },
    ],
  },
  weldknow: {
    appName: 'WeldKnow',
    appIcon: BookOpen,
    appLogo: getAppLogoConfig('weldknow'),
    getMenuItems: () => [],
  },
  weldchat: {
    appName: 'WeldChat',
    appIcon: MessagesSquare,
    appLogo: getAppLogoConfig('weldchat'),
    getMenuItems: () => [],
  },
  weldcall: {
    appName: 'WeldCall',
    appIcon: Phone,
    appLogo: getAppLogoConfig('weldcall'),
    getMenuItems: (t) => [
      {
        group: t.navigation.moduleSidebar.groups.general,
        items: [
          { title: t.navigation.moduleSidebar.weldcall.newCall, href: '/weldcall', icon: Plus },
          { title: t.navigation.moduleSidebar.weldcall.history, href: '/weldcall/history', icon: History },
          { title: t.navigation.moduleSidebar.weldcall.people, href: '/weldcall/people', icon: User },
          { title: t.navigation.moduleSidebar.weldcall.analytics, href: '/weldcall/analytics', icon: BarChart3, permission: 'weldcall:analytics:read' },
        ],
      },
    ],
  },
  welddrive: {
    appName: 'WeldDrive',
    appIcon: HardDrive,
    appLogo: getAppLogoConfig('welddrive'),
    getMenuItems: (t) => [
      {
        group: t.navigation.moduleSidebar.groups.general,
        items: [
          { title: t.navigation.moduleSidebar.welddrive.myDrive, href: '/welddrive', icon: HardDrive },
          { title: t.navigation.moduleSidebar.welddrive.sharedWithMe, href: '/welddrive/shared', icon: Share },
          { title: t.navigation.moduleSidebar.welddrive.allFiles, href: '/welddrive/all-files', icon: FolderOpen },
          { title: t.navigation.moduleSidebar.welddrive.recent, href: '/welddrive/recent', icon: Clock },
          { title: t.navigation.moduleSidebar.welddrive.starred, href: '/welddrive/starred', icon: Star },
          { title: t.navigation.moduleSidebar.welddrive.uploads, href: '/welddrive/uploads', icon: CloudUpload },
          { title: t.navigation.moduleSidebar.welddrive.trash, href: '/welddrive/trash', icon: Trash2 },
        ],
      },
    ],
  },
  weldbooks: {
    appName: 'WeldBooks',
    appIcon: Calculator,
    appLogo: getAppLogoConfig('weldbooks'),
    // The owner's menu first (plan "weldbooks-connected-ux"): what to do, then
    // sales, purchases, the bank and contacts, reports, and the accountant's
    // books. Quotes, unbilled time and pay bills join when they exist.
    getMenuItems: (t) => {
      const nav = t.navigation.moduleSidebar.weldbooks;
      const groups = t.navigation.moduleSidebar.groups;
      return [
        {
          // No heading: Today, Overview and To process head the menu.
          group: '',
          items: [
            // Only where the edition has the assistant (`books-assistant`): the route guard, the menu hook and the palette hide them elsewhere.
            { title: t.weldbooksAssistant.menu.today, href: '/weldbooks/today', icon: Sun },
            { title: t.weldbooksAssistant.menu.questions, href: '/weldbooks/today/questions', icon: MessageCircleQuestion },
            { title: t.weldbooksAssistant.menu.done, href: '/weldbooks/today/done', icon: CheckCheck },
            { title: nav.overview, href: '/weldbooks', icon: LayoutDashboard },
            // Only where the edition serves `/api/accounting-todo` (the route guard hides it elsewhere).
            { title: nav.toProcess, href: '/weldbooks/to-process', icon: ListChecks },
          ],
        },
        {
          group: groups.sales,
          items: [
            // Credit notes are a filter of this list (`?show=credit_notes`).
            { title: nav.invoices, href: '/weldbooks/invoices', icon: ReceiptText },
            // Only where the edition has quotes (`books-quotes`): the menu hook and the palette hide it elsewhere.
            { title: nav.quotes, href: '/weldbooks/quotes', icon: ScrollText },
            // Only where the edition bills time (`books-time-billing`): the menu hook and the palette hide it elsewhere.
            { title: t.weldbooksContactPage.menu.unbilledTime, href: '/weldbooks/time/unbilled', icon: Hourglass },
            { title: nav.recurring, href: '/weldbooks/recurring', icon: RefreshCw },
          ],
        },
        {
          group: groups.purchases,
          items: [
            { title: nav.inbox, href: '/weldbooks/documents', icon: FileSearch },
            { title: nav.billsAndReceipts, href: '/weldbooks/bills', icon: CreditCard },
            { title: nav.receivedNfe, href: '/weldbooks/received-nfe', icon: FileInput },
            // Only where the edition serves SEPA batches (`books-sepa-batches`; the route guard hides it elsewhere).
            { title: nav.payBills, href: '/weldbooks/purchases/pay', icon: Send },
            { title: nav.paymentRuns, href: '/weldbooks/payment-runs', icon: Banknote },
          ],
        },
        {
          group: groups.bank,
          items: [
            { title: nav.transactions, href: '/weldbooks/banking/transactions', icon: ArrowLeftRight },
            { title: nav.accountsShort, href: '/weldbooks/banking', icon: Landmark },
            { title: nav.rules, href: '/weldbooks/banking/rules', icon: Wand2 },
            { title: nav.reconciliation, href: '/weldbooks/banking/reconciliation', icon: Building2 },
            { title: nav.importStatements, href: '/weldbooks/banking/import', icon: Upload },
            { title: nav.statementReconciliation, href: '/weldbooks/banking/statements', icon: ClipboardCheck },
            { title: nav.deposits, href: '/weldbooks/deposits', icon: Wallet },
            { title: nav.bankFeeds, href: '/weldbooks/banking/feeds', icon: Link2 },
          ],
        },
        {
          // Customers and suppliers are one list with a role filter.
          group: groups.contacts,
          items: [{ title: nav.contacts, href: '/weldbooks/contacts', icon: Users }],
        },
        {
          group: groups.reports,
          items: [
            { title: nav.profitLoss, href: '/weldbooks/reports/profit-loss', icon: BarChart3 },
            { title: nav.balanceSheet, href: '/weldbooks/reports/balance-sheet', icon: BarChart3 },
            { title: nav.vatReturns, href: '/weldbooks/vat', icon: Receipt },
            { title: nav.agedReceivables, href: '/weldbooks/reports/aged-receivables', icon: BarChart3 },
            { title: nav.agedPayables, href: '/weldbooks/reports/aged-payables', icon: BarChart3 },
            { title: nav.cashFlow, href: '/weldbooks/reports/cash-flow', icon: BarChart3 },
            { title: nav.generalLedger, href: '/weldbooks/reports/general-ledger', icon: BookOpen },
            { title: nav.taxWorksheet, href: '/weldbooks/reports/tax-worksheet', icon: FileSpreadsheet },
          ],
        },
        {
          group: groups.accountant,
          items: [
            // Questions on records (edition feature `books-questions`; the sidebar hook drops it where there are none).
            { title: nav.questions, href: '/weldbooks/questions', icon: MessageCircleQuestion },
            { title: nav.journalEntries, href: '/weldbooks/journal', icon: TextAlignStart },
            { title: nav.chartOfAccounts, href: '/weldbooks/accounts', icon: WalletCards },
            // Opening and closing periods is month-end work, not configuration.
            { title: nav.fiscalPeriods, href: '/weldbooks/fiscal-periods', icon: CalendarRange },
            { title: nav.trialBalance, href: '/weldbooks/reports/trial-balance', icon: BarChart3 },
            { title: nav.annualReports, href: '/weldbooks/annual-reports', icon: BookCheck },
            { title: nav.fixedAssets, href: '/weldbooks/fixed-assets', icon: SquareChartGantt },
            { title: nav.payroll, href: '/weldbooks/payroll', icon: HandCoins },
          ],
        },
        {
          group: groups.tax,
          items: [
            { title: nav.salesTaxCenter, href: '/weldbooks/sales-tax', icon: Percent },
            { title: nav.exemptionCertificates, href: '/weldbooks/sales-tax/certificates', icon: ShieldCheck },
            { title: nav.nexus, href: '/weldbooks/sales-tax/nexus', icon: Radar },
            { title: nav.form1099, href: '/weldbooks/form-1099', icon: FileText },
            { title: nav.taxCalendar, href: '/weldbooks/tax-calendar', icon: CalendarClock },
          ],
        },
        // No settings here: dimensions, sales tax and payment runs are in
        // Settings → Apps → WeldBooks, the entity's books in Settings → Entities.
      ];
    },
  },
  agents: {
    appName: 'WeldAgent',
    appIcon: Bot,
    appLogo: getAppLogoConfig('weldagent'),
    getMenuItems: (t) => [
      {
        group: t.navigation.moduleSidebar.groups.general,
        items: [
          { title: t.navigation.moduleSidebar.agents.allAgents, href: '/agents', icon: Bot },
        ],
      },
    ],
  },
  social: {
    appName: 'WeldSocial',
    appIcon: Share2,
    appLogo: getAppLogoConfig('social'),
    getMenuItems: (t) => [
      {
        group: t.navigation.moduleSidebar.groups.general,
        items: [
          { title: t.navigation.moduleSidebar.social.dashboard, href: '/social/dashboard', icon: LayoutDashboard },
          { title: t.navigation.moduleSidebar.social.queue, href: '/social/queue', icon: Clock },
          { title: t.navigation.moduleSidebar.social.calendar, href: '/social/calendar', icon: CalendarDays },
          { title: t.navigation.moduleSidebar.social.drafts, href: '/social/drafts', icon: FileText },
          { title: t.navigation.moduleSidebar.social.analytics, href: '/social/analytics', icon: BarChart3 },
          { title: t.navigation.moduleSidebar.social.campaigns, href: '/social/campaigns', icon: Megaphone },
          { title: t.navigation.moduleSidebar.social.approvals, href: '/social/approvals', icon: CircleCheck },
          // The connected profiles you post to. Stays in the app: the
          // providers' OAuth redirect URIs are registered on this path.
          { title: t.navigation.moduleSidebar.social.accounts, href: '/social/accounts', icon: Link2 },
        ],
      },
      // Team and settings are in Settings → Apps → WeldSocial.
    ],
  },
  home: {
    appName: 'WeldSuite',
    appIcon: Sparkles,
    appLogo: getAppLogoConfig('weldsuite'),
    getMenuItems: () => [],
  },
  // Menu, translated title and back button come from useSettingsSidebarItems.
  settings: {
    appName: 'Settings',
    appIcon: ChevronLeft,
    getMenuItems: () => [],
  },
};

export function getModuleKey(pathname: string): string | null {
  if (pathname.startsWith('/preview/help-docs')) {
    return 'weldhost';
  }
  if (pathname === '/' || pathname === '' || pathname === '/new-chat' || pathname.startsWith('/new-chat/')) {
    return 'home';
  }
  // Hosted WeldApps: `/apps/{code}` (+ optional subpaths for sidebar sections).
  const userAppMatch = /^\/apps\/([a-z][a-z0-9-]*)(?:\/|$)/.exec(pathname);
  if (userAppMatch) {
    return `user-app:${userAppMatch[1]}`;
  }
  // WeldObjects custom objects: `/objects/{slug}` (+ `/{recordId}`).
  const objectMatch = /^\/objects\/([^/]+)(?:\/|$)/.exec(pathname);
  if (objectMatch) {
    return `object:${objectMatch[1]}`;
  }
  const first = pathname.split('/').find(Boolean);
  if (first && MODULE_CONFIGS[first]) {
    return first;
  }
  return null;
}
