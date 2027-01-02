import { getTranslations } from '@weldsuite/i18n';
import {
  Building2,
  CreditCard,
  Flag,
  FileText,
  Flame,
  Globe,
  Handshake,
  KeyRound,
  LayoutDashboard,
  MailWarning,
  Megaphone,
  History,
  ListTree,
  PackagePlus,
  ShieldCheck,
  UserCog,
  UserRound,
  Users,
  type LucideIcon,
} from 'lucide-react';

/**
 * The admin console mirrors the platform's two-level navigation:
 *
 *   rail (64px, far left)  →  one icon per AREA
 *   module sidebar (16rem) →  the pages inside the active area
 *
 * Both are driven off this single table so they can never drift apart.
 */

export interface NavItem {
  title: string;
  href: string;
  icon: LucideIcon;
}

export interface NavGroup {
  group: string;
  items: NavItem[];
}

export interface NavArea {
  /** Stable key, also used to resolve the active area from the pathname. */
  key: string;
  /** Shown in the module sidebar header and the rail tooltip. */
  name: string;
  icon: LucideIcon;
  /** Where the rail icon points. */
  href: string;
  /** Extra path prefixes that also belong to this area. */
  matches?: string[];
  groups: NavGroup[];
}

/** The areas, groups and items of the console. */
export function getNavAreas(): NavArea[] {
  const billing = getTranslations('admin').nav;
  const t = getTranslations('admin').shell;
  const pricing = getTranslations('host').adminPricing;
  return [
  {
    key: 'overview',
    name: t.overview,
    icon: LayoutDashboard,
    href: '/',
    groups: [
      {
        group: t.consoleGroup,
        items: [{ title: t.overview, href: '/', icon: LayoutDashboard }],
      },
      {
        group: t.jumpToGroup,
        items: [
          { title: t.accessRequests, href: '/access-requests', icon: ShieldCheck },
          { title: t.warmupNetwork, href: '/warmup', icon: Flame },
          { title: t.outboundMail, href: '/outbound-mail', icon: MailWarning },
          { title: t.licence, href: '/licence', icon: KeyRound },
          { title: pricing.navJumpTo, href: '/domain-pricing', icon: Globe },
          { title: 'WeldForms', href: '/weldforms', icon: FileText },
          { title: t.workspaces, href: '/workspaces', icon: Building2 },
          { title: t.users, href: '/users', icon: UserRound },
          { title: billing.resellers, href: '/resellers', icon: Handshake },
          { title: billing.plans, href: '/plans', icon: CreditCard },
          { title: billing.activity, href: '/activity', icon: History },
          { title: billing.adResults, href: '/ad-results', icon: Megaphone },
          { title: billing.staff, href: '/staff', icon: UserCog },
          { title: billing.flags, href: '/flags', icon: Flag },
        ],
      },
    ],
  },
  {
    key: 'access-requests',
    name: t.accessRequests,
    icon: ShieldCheck,
    href: '/access-requests',
    groups: [
      {
        group: t.reviewGroup,
        items: [{ title: t.accessRequests, href: '/access-requests', icon: ShieldCheck }],
      },
    ],
  },
  {
    key: 'warmup',
    name: t.warmupNetwork,
    icon: Flame,
    href: '/warmup',
    groups: [
      {
        group: 'WeldReach',
        items: [{ title: t.warmupNetwork, href: '/warmup', icon: Flame }],
      },
    ],
  },
  {
    key: 'outbound-mail',
    name: t.outboundMail,
    icon: MailWarning,
    href: '/outbound-mail',
    groups: [
      {
        group: 'WeldMail',
        items: [{ title: t.outboundMail, href: '/outbound-mail', icon: MailWarning }],
      },
    ],
  },
  {
    key: 'licence',
    name: t.licence,
    icon: KeyRound,
    href: '/licence',
    groups: [
      {
        group: billing.licenceGroup,
        items: [{ title: t.licence, href: '/licence', icon: KeyRound }],
      },
    ],
  },
  {
    key: 'domain-pricing',
    name: pricing.navArea,
    icon: Globe,
    href: '/domain-pricing',
    groups: [
      {
        group: pricing.navGroup,
        items: [{ title: pricing.navCatalog, href: '/domain-pricing', icon: ListTree }],
      },
    ],
  },
  {
    key: 'weldforms',
    name: 'WeldForms',
    icon: FileText,
    href: '/weldforms',
    groups: [
      {
        group: t.moderationGroup,
        items: [{ title: 'WeldForms', href: '/weldforms', icon: FileText }],
      },
    ],
  },
  {
    key: 'workspaces',
    name: t.workspaces,
    icon: Building2,
    href: '/workspaces',
    groups: [
      {
        group: t.tenantsGroup,
        items: [{ title: t.allWorkspaces, href: '/workspaces', icon: Users }],
      },
    ],
  },
  {
    key: 'users',
    name: t.users,
    icon: UserRound,
    href: '/users',
    groups: [
      {
        group: t.tenantsGroup,
        items: [{ title: t.allUsers, href: '/users', icon: UserRound }],
      },
    ],
  },
  {
    key: 'staff',
    name: billing.staff,
    icon: UserCog,
    href: '/staff',
    groups: [{ group: billing.staffGroup, items: [{ title: billing.staffList, href: '/staff', icon: UserCog }] }],
  },
  {
    key: 'resellers',
    name: billing.resellers,
    icon: Handshake,
    href: '/resellers',
    groups: [
      { group: billing.resellersGroup, items: [{ title: billing.resellersList, href: '/resellers', icon: Handshake }] },
    ],
  },
  {
    key: 'flags',
    name: billing.flags,
    icon: Flag,
    href: '/flags',
    groups: [{ group: billing.flagsGroup, items: [{ title: billing.flagsList, href: '/flags', icon: Flag }] }],
  },
  {
    key: 'billing',
    name: billing.billingArea,
    icon: CreditCard,
    href: '/plans',
    matches: ['/activity', '/ad-results'],
    groups: [
      {
        group: billing.catalogGroup,
        items: [
          { title: billing.plans, href: '/plans', icon: ListTree },
          { title: billing.newPlan, href: '/plans/new', icon: PackagePlus },
        ],
      },
      {
        group: billing.auditGroup,
        items: [{ title: billing.activity, href: '/activity', icon: History }],
      },
      {
        group: billing.adResults,
        items: [{ title: billing.adResults, href: '/ad-results', icon: Megaphone }],
      },
    ],
  },
  ];
}

/** Resolve the area that owns `pathname`, falling back to Overview. */
export function getActiveArea(pathname: string): NavArea {
  const areas = getNavAreas();
  const match = areas.filter((area) => area.href !== '/').find((area) => {
    const prefixes = [area.href, ...(area.matches ?? [])];
    return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  });
  return match ?? areas[0]!;
}

/**
 * Active-state matching, same rule the platform's sidebar uses: exact match, or
 * a strictly deeper nested route (so `/apps` doesn't light up on `/apps/new`
 * when `/apps/new` is itself a nav item — that one wins by exact match).
 */
export function isItemActive(pathname: string, href: string): boolean {
  if (pathname === href) return true;
  if (href === '/') return false;
  const hrefSegments = href.split('/').filter(Boolean).length;
  const pathSegments = pathname.split('/').filter(Boolean).length;
  return pathname.startsWith(`${href}/`) && pathSegments > hrefSegments;
}
