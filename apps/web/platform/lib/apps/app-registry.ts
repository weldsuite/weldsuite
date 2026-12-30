import {
  Users,
  SquareChartGantt,
  Headphones,
  Mail,
  Warehouse,
  BookText,
  Package,
  Globe,
  HardDrive,
  MessageCircle,
  CalendarDays,
  Video,
  Phone,
  Share2,
  ShoppingBag,
  FolderKanban,
  Bot,
  Database,
  Zap,
  Megaphone,
  Asterisk,
  UsersRound,
  Send,
  Table2,
  SquareMenu,
  StickyNote,
  Presentation,
  Signature,
  ChartSpline,
  ChartNoAxesCombined,
  GitPullRequest,
  ClipboardList,
  Newspaper,
  Images,
  Waypoints,
  type LucideIcon,
} from 'lucide-react';
import { getPermissionApp, normalizeAppCode } from '@weldsuite/permissions';
import type { AppLogo } from '@/components/app-sidebar-layout';

export interface AppAssets {
  /** Lucide icon used as fallback when no image logo exists */
  lucideIcon: LucideIcon;
  /** SVG icon path (small, square icon used in onboarding preview etc.) */
  icon?: string;
  /** Image logos for light/dark themes (used in sidebars, app store, etc.) */
  logo?: AppLogo;
  /** CSS class override for the sidebar icon size (visual alignment) */
  sidebarIconClass?: string;
  /** Hide this app from the onboarding app selection (still visible in app store) */
  hideFromOnboarding?: boolean;
}

function makeLogo(appCode: string, opts?: { iconClassName?: string }): AppLogo {
  return {
    iconLight: `/assets/images/${appCode}/logo-light.png`,
    iconDark: `/assets/images/${appCode}/logo-dark.png`,
    textLight: `/assets/images/${appCode}/logo-text-light.png`,
    textDark: `/assets/images/${appCode}/logo-text-dark.png`,
    ...(opts?.iconClassName && { iconClassName: opts.iconClassName }),
  };
}

// `?v=2`: same immutable /assets/* caching as WeldBooks below, the redrawn
// mark needs a new URL or browsers keep the old three-door warehouse.
const WELDSTASH_ASSETS: AppAssets = {
  lucideIcon: Warehouse,
  icon: '/assets/images/weldstash/icon.svg?v=3',
  logo: {
    iconLight: '/assets/images/weldstash/logo-light.svg?v=3',
    iconDark: '/assets/images/weldstash/logo-dark.svg?v=3',
  },
  sidebarIconClass: 'h-6 w-6 object-contain',
};

/**
 * Centralized registry of all first-party app visual assets.
 *
 * Every consumer (sidebar, onboarding, app store, module sidebar, etc.)
 * should import from here instead of maintaining its own icon/logo map.
 */
export const APP_REGISTRY: Record<string, AppAssets> = {
  weldcrm: {
    lucideIcon: Users,
    icon: '/assets/images/weldcrm/icon.svg',
    logo: {
      iconLight: '/assets/images/weldcrm/logo-light.svg',
      iconDark: '/assets/images/weldcrm/logo-dark.svg',
      textLight: '/assets/images/weldcrm/logo-text-light.svg',
      textDark: '/assets/images/weldcrm/logo-text-dark.svg',
    },
  },
  welddesk: {
    lucideIcon: Headphones,
    icon: '/assets/images/welddesk/icon.svg',
    logo: makeLogo('welddesk'),
  },
  weldmail: {
    lucideIcon: Mail,
    icon: '/assets/images/weldmail/icon.svg',
    logo: makeLogo('weldmail', { iconClassName: 'h-[22px] w-[22px] shrink-0 object-contain' }),
  },
  weldflow: {
    lucideIcon: FolderKanban,
    icon: '/assets/images/weldflow/icon-projects.svg',
    logo: makeLogo('weldflow'),
    sidebarIconClass: 'h-7 w-7',
  },
  // WeldConnect. Icon-only logo like WeldSheets: a filled square with two
  // workflow steps and the connector between them cut out.
  // `?v=2`: same immutable /assets/* caching as WeldBooks below, the redrawn
  // mark needs a new URL or browsers keep the old one.
  weldconnect: {
    lucideIcon: Zap,
    icon: '/assets/images/weldconnect/icon.svg?v=2',
    logo: {
      iconLight: '/assets/images/weldconnect/logo-light.svg?v=2',
      iconDark: '/assets/images/weldconnect/logo-dark.svg?v=2',
    },
    sidebarIconClass: 'h-6 w-6 object-contain',
  },
  weldhost: {
    lucideIcon: Globe,
    icon: '/assets/images/weldhost/icon.svg',
    logo: makeLogo('weldhost', { iconClassName: 'h-[22px] w-[22px] shrink-0 object-contain' }),
    sidebarIconClass: 'h-[27px] w-[27px]',
  },
  // WeldPass. Icon-only logo like welddata/weldbooks: Lucide's asterisk with a
  // heavier stroke — wordmark variants need the brand typeface and can be
  // added later.
  // `?v=2`: same immutable /assets/* caching as WeldBooks below, the redrawn
  // mark needs a new URL or browsers keep the old key.
  weldpass: {
    lucideIcon: Asterisk,
    icon: '/assets/images/weldpass/icon.svg?v=2',
    logo: {
      iconLight: '/assets/images/weldpass/logo-light.svg?v=2',
      iconDark: '/assets/images/weldpass/logo-dark.svg?v=2',
    },
    sidebarIconClass: 'h-6 w-6 object-contain',
  },
  // WeldSheets. Icon-only logo like WeldPass: Lucide's table-2, filled, with
  // its two grid lines cut out inside the border.
  // `?v=2`: same immutable /assets/* caching as WeldBooks below, the redrawn
  // mark needs a new URL or browsers keep the old grid of cells.
  weldsheets: {
    lucideIcon: Table2,
    icon: '/assets/images/weldsheets/icon.svg?v=2',
    logo: {
      iconLight: '/assets/images/weldsheets/logo-light.svg?v=2',
      iconDark: '/assets/images/weldsheets/logo-dark.svg?v=2',
    },
    sidebarIconClass: 'h-6 w-6 object-contain',
  },
  // WeldSign. Icon-only logo like WeldPass: a signature over a signing line.
  // `?v=2`: same immutable /assets/* caching as WeldBooks below, the recropped
  // mark needs a new URL or browsers keep the old, smaller one.
  weldsign: {
    lucideIcon: Signature,
    icon: '/assets/images/weldsign/icon.svg?v=2',
    logo: {
      iconLight: '/assets/images/weldsign/logo-light.svg?v=2',
      iconDark: '/assets/images/weldsign/logo-dark.svg?v=2',
    },
    sidebarIconClass: 'h-6 w-6 object-contain',
  },
  // WeldPanel. Icon-only logo like WeldSheets: a filled square with three
  // rising columns cut out.
  // `?v=2`: same immutable /assets/* caching as WeldBooks below, the redrawn
  // mark needs a new URL or browsers keep the old one.
  weldpanel: {
    lucideIcon: ChartSpline,
    icon: '/assets/images/weldpanel/icon.svg?v=2',
    logo: {
      iconLight: '/assets/images/weldpanel/logo-light.svg?v=2',
      iconDark: '/assets/images/weldpanel/logo-dark.svg?v=2',
    },
    sidebarIconClass: 'h-6 w-6 object-contain',
  },
  // WeldForms. Icon-only logo like WeldSheets: a filled square with two
  // checked answer rows cut out. `?v=2` as for WeldPanel.
  weldforms: {
    lucideIcon: ClipboardList,
    icon: '/assets/images/weldforms/icon.svg?v=2',
    logo: {
      iconLight: '/assets/images/weldforms/logo-light.svg?v=2',
      iconDark: '/assets/images/weldforms/logo-dark.svg?v=2',
    },
    sidebarIconClass: 'h-6 w-6 object-contain',
  },
  // WeldInsights. Icon-only logo like WeldSheets: a filled square with Lucide's
  // chart-column cut out. `?v=3` as for WeldPanel (redrawn twice).
  weldinsights: {
    lucideIcon: ChartNoAxesCombined,
    icon: '/assets/images/weldinsights/icon.svg?v=3',
    logo: {
      iconLight: '/assets/images/weldinsights/logo-light.svg?v=3',
      iconDark: '/assets/images/weldinsights/logo-dark.svg?v=3',
    },
    sidebarIconClass: 'h-6 w-6 object-contain',
  },
  // WeldMerge. Icon-only logo like WeldSheets: a filled square with a merging
  // branch cut out. `?v=2` as for WeldPanel.
  weldmerge: {
    lucideIcon: GitPullRequest,
    icon: '/assets/images/weldmerge/icon.svg?v=2',
    logo: {
      iconLight: '/assets/images/weldmerge/logo-light.svg?v=2',
      iconDark: '/assets/images/weldmerge/logo-dark.svg?v=2',
    },
    sidebarIconClass: 'h-6 w-6 object-contain',
  },
  // WeldDocs. Icon-only logo like WeldPass: Lucide's square-text, filled, with
  // its three text lines cut out. The fallback is square-menu, the nearest
  // icon this lucide-react version ships.
  // `?v=2`: same immutable /assets/* caching as WeldBooks below, the redrawn
  // mark needs a new URL or browsers keep the old outlined page.
  welddocs: {
    lucideIcon: SquareMenu,
    icon: '/assets/images/welddocs/icon.svg?v=2',
    logo: {
      iconLight: '/assets/images/welddocs/logo-light.svg?v=2',
      iconDark: '/assets/images/welddocs/logo-dark.svg?v=2',
    },
    sidebarIconClass: 'h-6 w-6 object-contain',
  },
  // WeldBoard (whiteboards). Icon-only logo like WeldSheets: a filled square
  // with a freehand scribble cut out. `?v=2` as for WeldPanel.
  weldboard: {
    lucideIcon: StickyNote,
    icon: '/assets/images/weldboard/icon.svg?v=2',
    logo: {
      iconLight: '/assets/images/weldboard/logo-light.svg?v=2',
      iconDark: '/assets/images/weldboard/logo-dark.svg?v=2',
    },
    sidebarIconClass: 'h-6 w-6 object-contain',
  },
  // WeldSlides (presentations). Icon-only logo like WeldDocs: a filled rounded
  // square with a slide (a title bar and a block) cut out. `?v=2`: the title bar
  // moved down, and /assets/* is cached as immutable, so it needs a new URL.
  weldslides: {
    lucideIcon: Presentation,
    icon: '/assets/images/weldslides/icon.svg?v=2',
    logo: {
      iconLight: '/assets/images/weldslides/logo-light.svg?v=2',
      iconDark: '/assets/images/weldslides/logo-dark.svg?v=2',
    },
    sidebarIconClass: 'h-6 w-6 object-contain',
  },
  // WeldPhotos. Icon-only logo like WeldSlides: a filled rounded square with a
  // sun and hills cut out.
  weldphotos: {
    lucideIcon: Images,
    icon: '/assets/images/weldphotos/icon.svg',
    logo: {
      iconLight: '/assets/images/weldphotos/logo-light.svg',
      iconDark: '/assets/images/weldphotos/logo-dark.svg',
    },
    sidebarIconClass: 'h-6 w-6 object-contain',
  },
  // WeldVPN. Icon-only logo like WeldHR: Lucide's shield, filled, no square.
  // `?v=2`: same immutable /assets/* caching as WeldBooks below, the redrawn
  // mark needs a new URL or browsers keep the old square.
  weldvpn: {
    lucideIcon: Waypoints,
    icon: '/assets/images/weldvpn/icon.svg?v=2',
    logo: {
      iconLight: '/assets/images/weldvpn/logo-light.svg?v=2',
      iconDark: '/assets/images/weldvpn/logo-dark.svg?v=2',
    },
    sidebarIconClass: 'h-6 w-6 object-contain',
  },
  // WeldReach (cold email outreach, on request only). Icon-only logo like
  // WeldPass: a folded paper plane. Hidden from onboarding: it cannot be
  // installed until WeldSuite staff approve the workspace.
  weldreach: {
    lucideIcon: Send,
    icon: '/assets/images/weldreach/icon.svg',
    logo: {
      iconLight: '/assets/images/weldreach/logo-light.svg',
      iconDark: '/assets/images/weldreach/logo-dark.svg',
    },
    sidebarIconClass: 'h-6 w-6 object-contain',
    hideFromOnboarding: true,
  },
  // WeldBound (email marketing to people who opted in). Icon-only logo like
  // WeldDocs: a filled rounded square with an envelope cut out.
  weldbound: {
    lucideIcon: Newspaper,
    icon: '/assets/images/weldbound/icon.svg?v=1',
    logo: {
      iconLight: '/assets/images/weldbound/logo-light.svg?v=1',
      iconDark: '/assets/images/weldbound/logo-dark.svg?v=1',
    },
    sidebarIconClass: 'h-6 w-6 object-contain',
  },
  // WeldHR. Icon-only logo, same as WeldPass.
  // `?v=2`: same immutable /assets/* caching as WeldBooks below, the redrawn
  // mark needs a new URL or browsers keep the old three-person one.
  weldhr: {
    lucideIcon: UsersRound,
    icon: '/assets/images/weldhr/icon.svg?v=2',
    logo: {
      iconLight: '/assets/images/weldhr/logo-light.svg?v=2',
      iconDark: '/assets/images/weldhr/logo-dark.svg?v=2',
    },
    sidebarIconClass: 'h-6 w-6 object-contain',
  },
  weldchat: {
    lucideIcon: MessageCircle,
    icon: '/assets/images/weldchat/icon.svg',
    logo: makeLogo('weldchat'),
    sidebarIconClass: 'h-6 w-6 object-contain',
  },
  weldcalendar: {
    lucideIcon: CalendarDays,
    icon: '/assets/images/weldcalendar/icon.svg',
    logo: {
      iconLight: '/assets/images/weldcalendar/logo-light.svg',
      iconDark: '/assets/images/weldcalendar/logo-dark.svg',
      textLight: '/assets/images/weldcalendar/logo-text-light.png',
      textDark: '/assets/images/weldcalendar/logo-text-dark.png',
    },
    sidebarIconClass: 'h-6 w-6 object-contain',
  },
  welddrive: {
    lucideIcon: HardDrive,
    icon: '/assets/images/welddrive/icon.svg',
    logo: makeLogo('welddrive'),
    sidebarIconClass: 'h-6 w-6 object-contain',
  },
  weldmeet: {
    lucideIcon: Video,
    icon: '/assets/images/weldmeet/icon.svg',
    logo: {
      ...makeLogo('weldmeet', { iconClassName: 'h-auto w-6 shrink-0' }),
      // logo-dark.png is an all-white mark; keep the green one in dark mode too.
      iconDark: '/assets/images/weldmeet/logo-light.png',
    },
    sidebarIconClass: 'h-auto w-7 object-contain',
  },
  weldcall: {
    lucideIcon: Phone,
    icon: '/assets/images/weldcall/icon.svg',
    logo: {
      iconLight: '/assets/images/weldcall/icon.svg',
      iconDark: '/assets/images/weldcall/icon.svg',
      textLight: '/assets/images/weldcall/logo-text-light.svg',
      textDark: '/assets/images/weldcall/logo-text-dark.svg',
    },
  },
  welddata: {
    lucideIcon: Database,
    icon: '/assets/images/welddata/icon.svg',
    logo: {
      iconLight: '/assets/images/welddata/logo-light.svg',
      iconDark: '/assets/images/welddata/logo-dark.svg',
    },
  },
  // WeldBooks. Icon-only logo like WeldPass: Lucide's coins as bare lines at
  // Lucide's own 2 stroke, no square — wordmark variants need the brand
  // typeface and can be added later.
  // `?v=6`: public/_headers serves /assets/* as immutable for a year, so each
  // redrawn mark needs a new URL or browsers keep the previous one.
  weldbooks: {
    lucideIcon: BookText,
    icon: '/assets/images/weldbooks/icon.svg?v=6',
    logo: {
      iconLight: '/assets/images/weldbooks/logo-light.svg?v=6',
      iconDark: '/assets/images/weldbooks/logo-dark.svg?v=6',
    },
    sidebarIconClass: 'h-6 w-6 object-contain',
  },
  // WeldCommerce (rebuilt, EU edition only; ADR COM-009). Icon-only logo like
  // WeldSheets: a shop awning and door inside a screen frame.
  // `?v=2`: same immutable /assets/* caching as WeldBooks above, the old bag
  // mark lived at these paths and browsers would keep it.
  weldcommerce: {
    lucideIcon: ShoppingBag,
    icon: '/assets/images/weldcommerce/icon.svg?v=2',
    logo: {
      iconLight: '/assets/images/weldcommerce/logo-light.svg?v=2',
      iconDark: '/assets/images/weldcommerce/logo-dark.svg?v=2',
    },
    sidebarIconClass: 'h-6 w-6 object-contain',
  },
  // WeldAds. Icon-only logo, same as WeldBound.
  weldads: {
    lucideIcon: Megaphone,
    icon: '/assets/images/weldads/icon.svg?v=1',
    logo: {
      iconLight: '/assets/images/weldads/logo-light.svg?v=1',
      iconDark: '/assets/images/weldads/logo-dark.svg?v=1',
    },
    sidebarIconClass: 'h-6 w-6 object-contain',
  },
  // WeldKnow (workspace wiki / knowledge base). Icon-only logo like WeldSheets:
  // a filled square with three book spines cut out, the last one leaning —
  // wordmark variants need the brand typeface and can be added later.
  // `?v=3`: same immutable /assets/* caching as WeldBooks above, the redrawn
  // mark needs a new URL or browsers keep the previous one.
  weldknow: {
    lucideIcon: SquareChartGantt,
    icon: '/assets/images/weldknow/icon.svg?v=3',
    logo: {
      iconLight: '/assets/images/weldknow/logo-light.svg?v=3',
      iconDark: '/assets/images/weldknow/logo-dark.svg?v=3',
    },
    sidebarIconClass: 'h-6 w-6 object-contain',
  },
  // WeldStash (platform + mobile). Icon-only one-colour mark: a package seen
  // from a corner, its three faces pulled apart, no tile. Wordmark
  // variants need the brand typeface and can be added later.
  // `wms` is the legacy catalog code; keep both keys so APP_REGISTRY[code]
  // lookups (settings, member details) resolve without going through aliases.
  weldstash: WELDSTASH_ASSETS,
  wms: WELDSTASH_ASSETS,
  weldagent: {
    lucideIcon: Bot,
    icon: '/assets/images/weldagent/icon.svg',
    logo: {
      iconLight: '/assets/images/weldagent/logo-light.svg',
      iconDark: '/assets/images/weldagent/logo-dark.svg',
      textLight: '/assets/images/weldagent/logo-text-light.svg',
      textDark: '/assets/images/weldagent/logo-text-dark.svg',
      textClassName: 'h-auto w-[170px]',
    },
  },
  weldsuite: {
    lucideIcon: Bot,
    icon: '/assets/images/weldsuite/icon.svg',
    logo: makeLogo('weldsuite'),
  },
  // Analytics has no standalone brand — it reuses the WeldSuite logo icon.
  analytics: {
    lucideIcon: Bot,
    icon: '/assets/images/weldsuite/icon.svg',
    logo: makeLogo('weldsuite'),
  },
  // WeldSocial. Icon-only logo: Lucide's compass, filled, no square.
  // `?v=3`: same immutable /assets/* caching as WeldBooks above, the redrawn
  // mark needs a new URL or browsers keep the old square.
  social: {
    lucideIcon: Share2,
    icon: '/assets/images/social/icon.svg?v=3',
    logo: {
      iconLight: '/assets/images/social/logo-light.svg?v=3',
      iconDark: '/assets/images/social/logo-dark.svg?v=3',
    },
    sidebarIconClass: 'h-6 w-6 object-contain',
  },
};

/**
 * Legacy/short app codes (as returned by the onboarding catalog and some older
 * backends) mapped to their canonical `weld*` registry key. The registry is
 * keyed by the new module names, but callers may still pass the old codes —
 * without this bridge, lookups silently miss and brand logos disappear (e.g.
 * the onboarding app picker renders generic Lucide icons instead of logos).
 */
const LEGACY_CODE_ALIASES: Record<string, string> = {
  crm: 'weldcrm',
  projects: 'weldflow',
  task: 'weldconnect',
  tasks: 'weldconnect',
  connect: 'weldconnect',
  helpdesk: 'welddesk',
  desk: 'welddesk',
  mail: 'weldmail',
  host: 'weldhost',
  stash: 'weldstash',
  weldwms: 'weldstash',
  commerce: 'weldcommerce',
  accounting: 'weldbooks',
  books: 'weldbooks',
  meet: 'weldmeet',
  chat: 'weldchat',
  calendar: 'weldcalendar',
  drive: 'welddrive',
  call: 'weldcall',
  data: 'welddata',
  agent: 'weldagent',
  knowledge: 'weldknow',
  know: 'weldknow',
};

/** Resolve a possibly-legacy app code to its canonical registry key. */
export function resolveAppCode(code: string): string {
  if (!code) return code;
  if (APP_REGISTRY[code]) return code;
  const lower = code.toLowerCase();
  if (APP_REGISTRY[lower]) return lower;
  return LEGACY_CODE_ALIASES[lower] ?? lower;
}

/** Look up the registry assets for a code, resolving legacy aliases first. */
function lookupAssets(code: string): AppAssets | undefined {
  return APP_REGISTRY[resolveAppCode(code)];
}

/** Get the app logo image path for the given theme, or undefined if no logo exists. */
export function getAppLogo(code: string, theme: 'light' | 'dark'): string | undefined {
  const assets = lookupAssets(code);
  if (!assets?.logo) return undefined;
  return theme === 'dark' ? assets.logo.iconDark : assets.logo.iconLight;
}

/** Get the SVG icon path (small square icon), or undefined. */
export function getAppIcon(code: string): string | undefined {
  return lookupAssets(code)?.icon;
}

/** Get the Lucide fallback icon component, or Package as default. */
export function getAppLucideIcon(code: string): LucideIcon {
  return lookupAssets(code)?.lucideIcon ?? Package;
}

/** Get the AppLogo object for module sidebar configs, or undefined. */
export function getAppLogoConfig(code: string): AppLogo | undefined {
  return lookupAssets(code)?.logo;
}

/** Get the sidebar icon size class override, or undefined. */
export function getAppSidebarIconClass(code: string): string | undefined {
  return lookupAssets(code)?.sidebarIconClass;
}

/**
 * The app's product name (WeldCRM, WeldDesk, WeldMail, …) for a code or a
 * legacy alias, else `fallback`. Apps are always shown by their own name, never
 * by a description of what they do ("Email", "Customer Support"). The name
 * comes from `PERMISSION_APPS`, so a catalog row that still carries an old
 * name (`CRM`, `Helpdesk`) shows the current one too.
 */
export function getAppName(code: string, fallback: string): string {
  const canonical = normalizeAppCode(code);
  return (canonical && getPermissionApp(canonical)?.label) || fallback;
}

/** Check if an app should be hidden from the onboarding flow. */
export function isHiddenFromOnboarding(code: string): boolean {
  return lookupAssets(code)?.hideFromOnboarding === true;
}
