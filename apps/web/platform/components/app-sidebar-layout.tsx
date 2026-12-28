
import * as React from "react"
import { useEffect, useCallback } from "react"
import { Tooltip, TooltipTrigger, TooltipContent } from '@weldsuite/ui/components/tooltip'
import { useMenuPathname } from '@/hooks/use-menu-pathname';
import { Link } from '@/lib/router';
import { useAuth } from "@/lib/auth"
import { useTheme } from '@/hooks/use-theme'
import { useSettings } from '@/providers/settings-provider'
import {
  DndContext,
  DragEndEvent,
  type Announcements,
  type UniqueIdentifier,
  PointerSensor,
  useSensor,
  useSensors,
  closestCenter,
} from '@dnd-kit/core';
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
  arrayMove,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarRail,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarMenuSub,
  SidebarMenuSubItem,
  SidebarMenuSubButton,
  useSidebar,
} from "@weldsuite/ui/components/sidebar"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@weldsuite/ui/components/collapsible"
import { LucideIcon, Plus, MoreVertical, ChevronDown, ChevronLeft, ChevronRight, Trash2, Copy, Download, Upload, Palette, ImageIcon, SquarePen, Building, User, Users, Briefcase, Target, Layers, Star, Heart, Zap, Globe, Mail, Phone, Calendar, FileText, FolderOpen, ShoppingBag, CreditCard, Truck, Package, Tag, Flag, ArrowUp, ArrowDown, Video, Settings, Smartphone, MessageSquare, Calculator, Lightbulb, Code2, Hash, Rocket } from "lucide-react"
import { cn } from "@/lib/utils"
import { ColoredSquareIcon } from "@/components/layout/colored-square-icon"
import { SidebarUserMenu, type UserInfo, type Workspace } from "@weldsuite/ui/components/sidebar-user-menu"
import { usePresenceMaybe } from "@/contexts/presence-context"
import { isFeatureAvailable, isModuleOffered } from "@/lib/edition"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from "@weldsuite/ui/components/dropdown-menu"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubTrigger,
  ContextMenuSubContent,
} from "@weldsuite/ui/components/context-menu"
import { Button } from "@weldsuite/ui/components/button"
import { useMobileNavActions } from "@/contexts/mobile-nav-context"
import { useIsMobile } from "@/hooks/use-mobile"
import { PartnerPortalLink } from "@/components/partner/partner-portal-link"
import { ResourceUsage } from "@/components/resource-usage"
import { CalendarLogoIcon } from "@/components/calendar-logo-icon"
import { BetaBadge } from "@/components/layout/beta-badge"
import { CountBadge } from "@weldsuite/ui/components/count-badge"
import { GlideIndicator } from "@weldsuite/ui/components/glide-indicator"
import type { MenuPermission } from "@/components/layout/menu-permission"
import { useI18n } from "@/lib/i18n/provider"
import type { TranslationsType } from "@/lib/i18n/types"

export { type UserInfo, type Workspace }

interface ItemAction {
  label: string;
  icon?: LucideIcon;
  onClick: () => void;
  /** Renders the item in red (delete-style actions). */
  destructive?: boolean;
  /** Draws a separator below this item (the ⋮ menu). */
  separatorAfter?: boolean;
  /** Draws a separator above this item (the right-click menu), e.g. before Archive. */
  separatorBefore?: boolean;
}

export interface MenuItemProps {
  title: string;
  href: string;
  icon: LucideIcon | React.ComponentType<{ className?: string }>;
  actions?: ItemAction[];
  /** Override pathname-based active matching (e.g. for items disambiguated by query string) */
  isActive?: boolean;
  /** Show title in bold (e.g. for unread channels) */
  bold?: boolean;
  /** Badge text shown next to the title (e.g. "@2" for mention count) */
  badge?: string;
  /** Spoken name of the badge ("3 reviews waiting for you"), when its text alone says too little. */
  badgeLabel?: string;
  subItems?: MenuItemProps[];
  onAddSubItem?: () => void;
  /** Use colored square background for icon */
  iconStyle?: 'default' | 'colored-square';
  /** Background color for colored-square style (e.g., 'bg-orange-500', 'bg-blue-500') */
  iconColor?: string;
  /** Show green indicator for active call */
  activeCall?: boolean;
  /** Type of active call (voice or video) */
  activeCallType?: 'voice' | 'video';
  /** ID of the active call (for joining) */
  activeCallId?: string;
  /** Callback when the active call icon is clicked */
  onJoinCall?: () => void;
  /** The user is in this row's call: while its page is open, the row turns green. */
  inCall?: boolean;
  /**
   * Optional permission key (format: `object:action`, e.g. `leads:read`), or a
   * list of keys where any one is enough. When set, the item is only shown to
   * users who have it. Items without a permission field always show.
   */
  permission?: MenuPermission;
  /** Unique ID for the item (used for context menu actions) */
  id?: string;
  /** Handler for deleting the item */
  onDelete?: () => void;
  /** Handler for duplicating the item */
  onDuplicate?: () => void;
  /** Handler for changing the icon color */
  onChangeColor?: (color: string) => void;
  /** Handler for changing the icon */
  onChangeIcon?: (icon: LucideIcon) => void;
  /** Handler for importing data */
  onImport?: () => void;
  /** Handler for exporting data */
  onExport?: () => void;
  /** Handler for renaming the item */
  onRename?: () => void;
  /** Handler for moving the item up */
  onMoveUp?: () => void;
  /** Handler for moving the item down */
  onMoveDown?: () => void;
  /**
   * Item-specific entries for a colored-square item's menu (dots button and
   * right-click), listed after the built-in entries and before Delete.
   */
  extraActions?: ItemAction[];
}

export interface MenuGroupProps {
  group: string;
  items: MenuItemProps[];
  customContent?: React.ReactNode;
  /**
   * Keep the group at the top of the sidebar while the menu below it scrolls,
   * for a context switcher every screen of the module depends on (WeldHR's
   * legal entity), so it is never scrolled out of view or cut in half.
   */
  sticky?: boolean;
  onAdd?: () => void;
  /**
   * Hide the hover "+" in the group header while `onAdd` stays set, e.g. when
   * the group's custom content already shows an add button for an empty
   * section. The mobile menu still uses `onAdd` for its own add button.
   */
  hideHeaderAdd?: boolean;
  customAddButton?: React.ReactNode;
  /** Enable drag-and-drop reordering for items in this group */
  draggable?: boolean;
  /** Called when items are reordered via drag-and-drop */
  onReorder?: (items: MenuItemProps[]) => void;
  /** Context menu items for right-clicking the group label */
  groupContextMenu?: { label: string; onClick: () => void; destructive?: boolean; icon?: React.ComponentType<{ className?: string }> }[];
  /** When true, items are hidden under the group label (still clickable to expand). */
  collapsed?: boolean;
  /** Called when the user clicks the group label / chevron to toggle collapse. */
  onToggleCollapse?: () => void;
  /** Stable identifier for cross-group drag-and-drop. Required when accepting cross-group drops. */
  groupKey?: string;
  /** Called when an item is dragged from another group into this one. */
  onCrossGroupDrop?: (itemId: string, fromGroupKey: string, toGroupKey: string) => void;
  /** Render this group even when it has no items (e.g. WeldChat sections that act as drop targets). */
  keepWhenEmpty?: boolean;
  /** When true, render items without a group header label (collapse controls are also suppressed). */
  hideLabel?: boolean;
  /** Override the label shown on the empty-state "+ Add ..." dashed button. Defaults to a singularized form of `group`. */
  addLabel?: string;
  /**
   * Unread conversations in the group: the label turns bold and shows the
   * count, so a collapsed group still signals.
   */
  unreadCount?: number;
  /** Unread @mentions in the group, shown as a red badge next to the label. */
  mentionCount?: number;
  /**
   * The group's items are still being fetched. While true and there are no
   * items yet, skeleton rows show instead of the empty-state "+ Add ..." button,
   * which would otherwise flash before the real items arrive.
   */
  loading?: boolean;
}

export interface EmailAccount {
  id: string;
  email: string;
  displayName?: string;
}

export interface AppLogo {
  /** Logo icon (collapsed state) - light theme */
  iconLight: string;
  /** Logo icon (collapsed state) - dark theme */
  iconDark: string;
  /** Logo with text (expanded state) - light theme (optional, falls back to icon + app name) */
  textLight?: string;
  /** Logo with text (expanded state) - dark theme (optional, falls back to icon + app name) */
  textDark?: string;
  /** Optional class override for the text logo size */
  textClassName?: string;
  /** Optional class override for the icon logo size */
  iconClassName?: string;
}

// Each `label` below is a stable identifier stored with the item; show it through
// `coloredSquareColorLabel` / `coloredSquareIconLabel`.
export const coloredSquareColors = [
  { value: 'bg-red-500', label: 'Red' }, // i18n-ignore: stable stored id
  { value: 'bg-pink-500', label: 'Pink' }, // i18n-ignore: stable stored id
  { value: 'bg-purple-500', label: 'Purple' }, // i18n-ignore: stable stored id
  { value: 'bg-indigo-500', label: 'Indigo' }, // i18n-ignore: stable stored id
  { value: 'bg-blue-500', label: 'Blue' }, // i18n-ignore: stable stored id
  { value: 'bg-cyan-500', label: 'Cyan' }, // i18n-ignore: stable stored id
  { value: 'bg-teal-500', label: 'Teal' }, // i18n-ignore: stable stored id
  { value: 'bg-green-500', label: 'Green' }, // i18n-ignore: stable stored id
  { value: 'bg-yellow-500', label: 'Yellow' }, // i18n-ignore: stable stored id
  { value: 'bg-orange-500', label: 'Orange' }, // i18n-ignore: stable stored id
  { value: 'bg-amber-500', label: 'Amber' }, // i18n-ignore: stable stored id
  { value: 'bg-gray-500', label: 'Gray' }, // i18n-ignore: stable stored id
];

// Available icons for colored-square items
export const coloredSquareIcons: { value: LucideIcon; label: string }[] = [
  { value: Building, label: 'Building' }, // i18n-ignore: stable stored id
  { value: User, label: 'User' }, // i18n-ignore: stable stored id
  { value: Users, label: 'Users' }, // i18n-ignore: stable stored id
  { value: Briefcase, label: 'Briefcase' }, // i18n-ignore: stable stored id
  { value: Target, label: 'Target' }, // i18n-ignore: stable stored id
  { value: Layers, label: 'Layers' }, // i18n-ignore: stable stored id
  { value: Star, label: 'Star' }, // i18n-ignore: stable stored id
  { value: Heart, label: 'Heart' }, // i18n-ignore: stable stored id
  { value: Zap, label: 'Zap' }, // i18n-ignore: stable stored id
  { value: Globe, label: 'Globe' }, // i18n-ignore: stable stored id
  { value: Mail, label: 'Mail' }, // i18n-ignore: stable stored id
  { value: Phone, label: 'Phone' }, // i18n-ignore: stable stored id
  { value: Calendar, label: 'Calendar' }, // i18n-ignore: stable stored id
  { value: FileText, label: 'File' }, // i18n-ignore: stable stored id
  { value: FolderOpen, label: 'Folder' }, // i18n-ignore: stable stored id
  { value: ShoppingBag, label: 'Shopping' }, // i18n-ignore: stable stored id
  { value: CreditCard, label: 'Card' }, // i18n-ignore: stable stored id
  { value: Truck, label: 'Truck' }, // i18n-ignore: stable stored id
  { value: Package, label: 'Package' }, // i18n-ignore: stable stored id
  { value: Tag, label: 'Tag' }, // i18n-ignore: stable stored id
  { value: Flag, label: 'Flag' }, // i18n-ignore: stable stored id
  { value: Settings, label: 'Settings' }, // i18n-ignore: stable stored id
  { value: Smartphone, label: 'Mobile' }, // i18n-ignore: stable stored id
  { value: MessageSquare, label: 'Chat' }, // i18n-ignore: stable stored id
  { value: Calculator, label: 'Calculator' }, // i18n-ignore: stable stored id
  { value: Lightbulb, label: 'Idea' }, // i18n-ignore: stable stored id
  { value: Code2, label: 'Code' }, // i18n-ignore: stable stored id
  { value: Hash, label: 'Hash' }, // i18n-ignore: stable stored id
  { value: Rocket, label: 'Rocket' }, // i18n-ignore: stable stored id
];

type ColoredSquareLabels = TranslationsType['common']['coloredSquare'];

/** Translated display name of a `coloredSquareColors` entry (its `label` stays the stable English identifier). */
export function coloredSquareColorLabel(labels: ColoredSquareLabels, label: string): string {
  return labels.colors[label.toLowerCase() as keyof ColoredSquareLabels['colors']] ?? label;
}

/** Translated display name of a `coloredSquareIcons` entry (its `label` stays the stable English identifier). */
export function coloredSquareIconLabel(labels: ColoredSquareLabels, label: string): string {
  return labels.icons[label.toLowerCase() as keyof ColoredSquareLabels['icons']] ?? label;
}

/** Resolve a stored icon label to a Lucide component (case-insensitive). */
export function findColoredSquareIconByLabel(label: string): LucideIcon | undefined {
  const normalized = label.trim().toLowerCase();
  if (!normalized) return undefined;
  return coloredSquareIcons.find((i) => i.label.toLowerCase() === normalized)?.value;
}

export interface AppSidebarLayoutProps extends React.ComponentProps<typeof Sidebar> {
  appName: string;
  appIcon: LucideIcon | React.ComponentType<{ className?: string }>;
  appLogo?: AppLogo;
  /** Show a "Beta" badge next to the app name in the sidebar header */
  appBeta?: boolean;
  menuItems: MenuGroupProps[];
  workspaceSwitcher?: React.ReactNode;
  /** Pinned under the menu, above the footer's border (WeldPanel's usage meter). */
  bottomContent?: React.ReactNode;
  footer?: React.ReactNode;
  // User menu props
  user?: UserInfo;
  currentWorkspace?: Workspace | null;
  workspaces?: Workspace[];
  onWorkspaceSwitch?: (workspaceId: string) => void;
  onWorkspaceCreate?: () => void;
  // Email account props (for mail module)
  currentEmailAccount?: EmailAccount | null;
  emailAccounts?: EmailAccount[];
  onEmailAccountSwitch?: (accountId: string) => void;
  onEmailAccountAdd?: () => void;
  defaultEmailAccountId?: string | null;
  onSetDefaultEmailAccount?: (accountId: string | null) => void;
  setDefaultLabel?: string;
  defaultLabel?: string;
  // Back button (for settings page)
  showBackButton?: boolean;
  onBack?: () => void;
  /**
   * When true (default) the sidebar's scrollbar is visually hidden while the
   * content still scrolls. Set to false to show the native scrollbar (e.g.
   * WeldChat, where long channel lists benefit from a visible scrollbar).
   */
  hideScrollbar?: boolean;
}

// Sortable wrapper for sidebar menu items (drag-and-drop reordering)
function SortableSidebarItem({ id, children }: Readonly<{ id: string; children: React.ReactNode }>) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
    position: 'relative' as const,
    zIndex: isDragging ? 50 : undefined,
  };

  return (
    <div ref={setNodeRef} style={style} {...attributes} {...listeners}>
      {children}
    </div>
  );
}

/**
 * Run a menu item's action once its menu has closed. Most items open a dialog;
 * opened while the menu is still closing, the menu hands focus back to its ⋮
 * trigger behind the dialog, so typing goes nowhere and the first click only
 * dismisses the menu. Give items `deferred(action)` and the menu content
 * `onCloseAutoFocus`.
 */
function useDeferredMenuAction() {
  const pending = React.useRef<(() => void) | null>(null);
  const deferred = React.useCallback(
    (action: () => void) => () => {
      pending.current = action;
    },
    [],
  );
  // Radix calls this once the content has unmounted, right before it puts focus
  // back on the trigger; the action runs after that, so its dialog takes focus last.
  const onCloseAutoFocus = React.useCallback(() => {
    const action = pending.current;
    pending.current = null;
    if (action) setTimeout(action, 0);
  }, []);
  return { deferred, onCloseAutoFocus };
}

function ActionDropdownContent({ actions }: Readonly<{ actions: ItemAction[] }>) {
  const { deferred, onCloseAutoFocus } = useDeferredMenuAction();
  return (
    <DropdownMenuContent align="end" onCloseAutoFocus={onCloseAutoFocus}>
      {actions.map((action, idx) => {
        const ActionIcon = action.icon;
        const isDelete = action.destructive === true;
        return (
          <React.Fragment key={action.label}>
            <DropdownMenuItem
              onSelect={deferred(action.onClick)}
              className={isDelete ? "text-red-600 focus:text-red-600 focus:bg-red-600/10 hover:bg-red-600/10" : ""}
            >
              {ActionIcon && <ActionIcon className={cn("mr-0.5 h-4 w-4", isDelete && "text-red-600")} />}
              {action.label}
            </DropdownMenuItem>
            {idx < actions.length - 1 && action.separatorAfter && (
              <DropdownMenuSeparator />
            )}
          </React.Fragment>
        );
      })}
    </DropdownMenuContent>
  );
}

interface SidebarBrandProps {
  showBackButton?: boolean;
  onBack?: () => void;
  appLogo?: AppLogo;
  AppIcon: AppSidebarLayoutProps['appIcon'];
  appName: string;
  appBeta?: boolean;
  state: ReturnType<typeof useSidebar>['state'];
  isDark: boolean;
}

function SidebarBrand({ showBackButton, onBack, appLogo, AppIcon, appName, appBeta, state, isDark }: Readonly<SidebarBrandProps>) {
  const { t } = useI18n();
  if (showBackButton) {
    return (
      <>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 shrink-0 -ml-2"
          onClick={onBack}
          aria-label={t.common.actions.back}
        >
          <ChevronLeft className="h-6 w-6" />
        </Button>
        {state === "expanded" && (
          <>
            <span className="text-lg font-semibold -ml-1">{appName}</span>
            {appBeta && <BetaBadge variant="inline" />}
          </>
        )}
      </>
    );
  }
  if (appLogo) {
    // Icon + app name lockup — a consistent, lightweight treatment
    // that suits the gray panel far better than the full-colour
    // branded wordmarks. Collapsed state shows just the icon.
    return (
      <>
        {appLogo.iconLight?.includes('/weldcalendar/') ? (
          <CalendarLogoIcon className={appLogo.iconClassName || "h-5 w-5 shrink-0"} />
        ) : (
          <img
            src={isDark ? appLogo.iconDark : appLogo.iconLight}
            alt={appName}
            width={64}
            height={64}
            className={appLogo.iconClassName || "h-5 w-5 shrink-0 object-contain"}
          />
        )}
        {state === "expanded" && (
          <>
            <span className="text-lg font-semibold">{appName}</span>
            {appBeta && <BetaBadge variant="inline" />}
          </>
        )}
      </>
    );
  }
  return (
    <>
      <AppIcon className="h-6 w-6 shrink-0" />
      {state === "expanded" && (
        <>
          <span className="text-lg font-semibold">{appName}</span>
          {appBeta && <BetaBadge variant="inline" />}
        </>
      )}
    </>
  );
}

/** Content-based keys (label + occurrence counter) for menu entries that have no id. */
function menuEntryKeys(menu: readonly { label: string }[]): string[] {
  const seen = new Map<string, number>();
  return menu.map((entry) => {
    const occurrence = seen.get(entry.label) ?? 0;
    seen.set(entry.label, occurrence + 1);
    return `${entry.label}:${occurrence}`;
  });
}

/** The group label, bold with its unread count and mention badge when the group has any. */
function GroupLabelText({ group }: Readonly<{ group: MenuGroupProps }>) {
  const { t, format } = useI18n();
  const unread = group.unreadCount ?? 0;
  const mentions = group.mentionCount ?? 0;
  return (
    <>
      <span className={cn(unread > 0 && 'font-semibold text-foreground')}>{group.group}</span>
      {unread > 0 && (
        <span
          className="text-[11px] tabular-nums text-muted-foreground"
          title={format(t.common.sidebarItemMenu.unreadInGroup, { count: unread })}
        >
          {unread}
        </span>
      )}
      {mentions > 0 && (
        <CountBadge
          count={mentions}
          title={format(t.common.sidebarItemMenu.mentionsInGroup, { count: mentions })}
          className="ml-0.5"
        />
      )}
    </>
  );
}

function GroupLabelWithMenu({ group }: Readonly<{ group: MenuGroupProps }>) {
  const { t } = useI18n();
  const moreActionsLabel = useMoreActionsLabel();
  const { deferred, onCloseAutoFocus } = useDeferredMenuAction();
  const menu = group.groupContextMenu ?? [];
  const menuKeys = menuEntryKeys(menu);
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div className="group/label relative flex items-center rounded-md px-1 py-0 -mx-1 transition-colors hover:bg-sidebar-accent">
          <SidebarGroupLabel
            className={cn('flex items-center gap-1 flex-1', group.onToggleCollapse && 'cursor-pointer select-none')}
            onClick={group.onToggleCollapse}
          >
            <GroupLabelText group={group} />
            {group.onToggleCollapse && (
              <span
                className="inline-flex items-center justify-center w-4 h-4 rounded text-muted-foreground"
                aria-label={group.collapsed ? t.common.sidebarItemMenu.expandGroup : t.common.sidebarItemMenu.collapseGroup}
              >
                {group.collapsed ? <ChevronRight className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
              </span>
            )}
          </SidebarGroupLabel>
          <div className="flex items-center gap-0.5">
            {group.customAddButton}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="opacity-0 group-hover/label:opacity-100 data-[state=open]:opacity-100 transition-opacity flex items-center justify-center w-5 h-5 rounded-[6px] hover:bg-black/[0.05] dark:hover:bg-black/20 data-[state=open]:bg-black/[0.05] dark:data-[state=open]:bg-black/20 text-muted-foreground outline-none ring-0 focus:ring-0 focus:outline-none focus-visible:outline-none focus-visible:ring-0"
                  aria-label={moreActionsLabel(group.group)}
                  onClick={(e) => e.stopPropagation()}
                >
                  <MoreVertical className="h-3.5 w-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44" onCloseAutoFocus={onCloseAutoFocus}>
                {menu.map((item, i) => {
                  const Icon = item.icon;
                  return (
                    <DropdownMenuItem
                      key={menuKeys[i]}
                      onSelect={deferred(item.onClick)}
                      className={item.destructive ? 'text-destructive focus:text-destructive focus:bg-destructive/10 hover:bg-destructive/10' : ''}
                    >
                      {Icon && <Icon className={`h-4 w-4 mr-0.5 ${item.destructive ? 'text-destructive' : ''}`} />}
                      {item.label}
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent onCloseAutoFocus={onCloseAutoFocus}>
        {menu.map((item, i) => {
          const Icon = item.icon;
          return (
            <ContextMenuItem
              key={menuKeys[i]}
              onSelect={deferred(item.onClick)}
              className={item.destructive ? 'text-destructive focus:text-destructive focus:bg-destructive/10 hover:bg-destructive/10' : ''}
            >
              {Icon && <Icon className={`h-4 w-4 mr-0.5 ${item.destructive ? 'text-destructive' : ''}`} />}
              {item.label}
            </ContextMenuItem>
          );
        })}
      </ContextMenuContent>
    </ContextMenu>
  );
}

function GroupLabelPlain({ group }: Readonly<{ group: MenuGroupProps }>) {
  const { t, format } = useI18n();
  let addButton: React.ReactNode = null;
  if (group.customAddButton) {
    addButton = group.customAddButton;
  } else if (group.onAdd && !group.hideHeaderAdd) {
    addButton = (
      <Button
        variant="ghost"
        size="icon"
        onClick={group.onAdd}
        className="opacity-0 group-hover/label:opacity-100 transition-opacity flex items-center justify-center w-5 h-5 rounded-[6px] hover:bg-black/[0.05] dark:hover:bg-black/20"
        style={{ marginLeft: '-12px' }}
      >
        <Plus className="w-4 h-4" />
        <span className="sr-only">{group.addLabel ?? format(t.common.sidebarItemMenu.addToGroup, { group: group.group })}</span>
      </Button>
    );
  }
  return (
    <div className="group/label relative flex items-center rounded-md px-1 py-0 -mx-1 transition-colors hover:bg-sidebar-accent">
      <SidebarGroupLabel
        className={cn('flex flex-1 items-center gap-1', group.onToggleCollapse && 'cursor-pointer select-none')}
        onClick={group.onToggleCollapse}
      >
        <GroupLabelText group={group} />
      </SidebarGroupLabel>
      {addButton}
      {/* At the far right of the row, in line with the scope switcher's
          up/down icon above it. */}
      {group.onToggleCollapse && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={group.onToggleCollapse}
          className="mr-2 flex items-center justify-center w-4 h-4 rounded text-muted-foreground hover:text-foreground"
          aria-label={group.collapsed ? t.common.sidebarItemMenu.expandGroup : t.common.sidebarItemMenu.collapseGroup}
        >
          {group.collapsed ? <ChevronRight className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
        </Button>
      )}
    </div>
  );
}

function SidebarGroupHeader({ group }: Readonly<{ group: MenuGroupProps }>) {
  if (!group.group || group.hideLabel) return null;
  if (group.groupContextMenu && group.groupContextMenu.length > 0) return <GroupLabelWithMenu group={group} />;
  return <GroupLabelPlain group={group} />;
}

/** Accessible name of a row's ⋮ menu trigger: "More actions for <row>". */
function useMoreActionsLabel() {
  const { t, format } = useI18n();
  return (name: string) => format(t.common.sidebarItemMenu.moreActionsFor, { name });
}

function SidebarSubItemRow({ subItem, pathname }: Readonly<{ subItem: MenuItemProps; pathname: string }>) {
  const isSubActive = pathname === subItem.href;
  const moreActionsLabel = useMoreActionsLabel();
  return (
    <SidebarMenuSubItem>
      <div
        className={cn(
          "group/subitem flex items-center justify-between rounded-md transition-colors hover:bg-accent"
        )}
      >
        <SidebarMenuSubButton asChild isActive={isSubActive} className="flex-1 hover:bg-transparent">
          <Link href={subItem.href} aria-current={isSubActive ? 'page' : undefined}>
            <span>{subItem.title}</span>
          </Link>
        </SidebarMenuSubButton>
        {subItem.actions && subItem.actions.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className={cn(
                  "h-6 w-6 mr-1 transition-opacity opacity-0 group-hover/subitem:opacity-100 hover:bg-muted-foreground/20 rounded-sm"
                )}
                aria-label={moreActionsLabel(subItem.title)}
                onClick={(e) => e.stopPropagation()}
              >
                <MoreVertical className="h-3 w-3" />
              </Button>
            </DropdownMenuTrigger>
            <ActionDropdownContent actions={subItem.actions} />
          </DropdownMenu>
        )}
      </div>
    </SidebarMenuSubItem>
  );
}

function SidebarItemWithSubItems({ item, pathname, isActive }: Readonly<{ item: MenuItemProps; pathname: string; isActive: boolean }>) {
  const Icon = item.icon;
  const moreActionsLabel = useMoreActionsLabel();
  return (
    <Collapsible defaultOpen className="group/collapsible">
      <SidebarMenuItem>
        <div className={cn("group/item flex items-center justify-between rounded-md transition-colors hover:bg-accent py-1", isActive && "bg-sidebar-accent")}>
          {/* The parent row opens its own page; the chevron folds the sub-items. */}
          <Link href={item.href} aria-current={pathname === item.href ? 'page' : undefined} className="flex items-center flex-1 min-w-0">
            <Icon className="h-4 w-4 ml-2 shrink-0" />
            <span className={cn("ml-2 truncate", item.bold || isActive ? "font-semibold text-foreground" : "text-muted-foreground")}>{item.title}</span>
            {item.badge && <CountBadge count={item.badge} label={item.badgeLabel} title={item.badgeLabel} className="ml-auto" />}
          </Link>
          <div className="flex items-center gap-0">
            {item.actions && item.actions.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={cn(
                      "h-6 w-6 transition-opacity opacity-0 group-hover/item:opacity-100 hover:bg-muted-foreground/20 rounded-sm"
                    )}
                    aria-label={moreActionsLabel(item.title)}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <MoreVertical className="h-3 w-3" />
                  </Button>
                </DropdownMenuTrigger>
                <ActionDropdownContent actions={item.actions} />
              </DropdownMenu>
            )}
            {item.onAddSubItem && (
              <Button
                variant="ghost"
                size="icon"
                className={cn(
                  "h-6 w-6 transition-opacity opacity-0 group-hover/item:opacity-100 hover:bg-muted-foreground/20 rounded-sm"
                )}
                onClick={(e) => {
                  e.stopPropagation();
                  item.onAddSubItem?.();
                }}
              >
                <Plus className="h-3 w-3" />
              </Button>
            )}
            <CollapsibleTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6 mr-1 hover:bg-muted-foreground/20 rounded-sm"
              >
                <ChevronDown className="h-4 w-4 transition-transform group-data-[state=open]/collapsible:rotate-180" />
              </Button>
            </CollapsibleTrigger>
          </div>
        </div>
        <CollapsibleContent>
          <SidebarMenuSub>
            {item.subItems?.map((subItem) => (
              <SidebarSubItemRow key={subItem.href} subItem={subItem} pathname={pathname} />
            ))}
          </SidebarMenuSub>
        </CollapsibleContent>
      </SidebarMenuItem>
    </Collapsible>
  );
}

/** The ⋮ menu of a colored-square item (exported for its test). */
export function ColoredItemDropdown({ item }: Readonly<{ item: MenuItemProps }>) {
  const { t } = useI18n();
  const tm = t.common.sidebarItemMenu;
  const moreActionsLabel = useMoreActionsLabel();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={cn(
            // Darker patch than the row's hover (`bg-accent`): a translucent
            // black overlay reads as a slightly darker version of the same area
            // in both light and dark themes (in dark, `bg-accent` alone matched
            // the row exactly and showed no contrast).
            "absolute right-1 h-6 w-6 transition-opacity opacity-0 group-hover/item:opacity-100 hover:bg-black/[0.05] dark:hover:bg-black/20 rounded-md"
          )}
          aria-label={moreActionsLabel(item.title)}
          onClick={(e) => e.stopPropagation()}
        >
          <MoreVertical className="h-3 w-3" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {item.onRename && (
          <DropdownMenuItem onClick={item.onRename} className="gap-2">
            <SquarePen className="h-4 w-4" />
            {tm.rename}
          </DropdownMenuItem>
        )}
        {(item.onMoveUp || item.onMoveDown) && (
          <>
            <DropdownMenuSeparator />
            {item.onMoveUp && (
              <DropdownMenuItem onClick={item.onMoveUp} className="gap-2">
                <ArrowUp className="h-4 w-4" />
                {tm.moveUp}
              </DropdownMenuItem>
            )}
            {item.onMoveDown && (
              <DropdownMenuItem onClick={item.onMoveDown} className="gap-2">
                <ArrowDown className="h-4 w-4" />
                {tm.moveDown}
              </DropdownMenuItem>
            )}
          </>
        )}
        {item.onRename && (item.onDuplicate || item.onExport || item.onImport) && (
          <DropdownMenuSeparator />
        )}
        {item.onDuplicate && (
          <DropdownMenuItem onClick={item.onDuplicate} className="gap-2">
            <Copy className="h-4 w-4" />
            {tm.duplicate}
          </DropdownMenuItem>
        )}
        {item.onExport && (
          <DropdownMenuItem onClick={item.onExport} className="gap-2">
            <Download className="h-4 w-4" />
            {tm.export}
          </DropdownMenuItem>
        )}
        {item.onImport && (
          <DropdownMenuItem onClick={item.onImport} className="gap-2">
            <Upload className="h-4 w-4" />
            {tm.import}
          </DropdownMenuItem>
        )}
        {hasExtraActions(item) && (
          <>
            {hasBuiltInEntries(item) && <DropdownMenuSeparator />}
            {item.extraActions.map((action) => {
              const ActionIcon = action.icon;
              return (
                <DropdownMenuItem key={action.label} onClick={action.onClick} className="gap-2">
                  {ActionIcon && <ActionIcon className="h-4 w-4" />}
                  {action.label}
                </DropdownMenuItem>
              );
            })}
          </>
        )}
        {(hasBuiltInEntries(item) || hasExtraActions(item)) && item.onDelete && (
          <DropdownMenuSeparator />
        )}
        {item.onDelete && (
          <DropdownMenuItem variant="destructive" onClick={item.onDelete} className="gap-2">
            <Trash2 className="h-4 w-4" />
            {tm.delete}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SidebarItemContent({ item, isActive, pathname, hasContextMenu }: Readonly<{ item: MenuItemProps; isActive: boolean; pathname: string; hasContextMenu: boolean }>) {
  const { t } = useI18n();
  const moreActionsLabel = useMoreActionsLabel();
  const Icon = item.icon;
  return (
    <div
      className={cn(
        "group/item relative flex items-center justify-between rounded-md transition-colors hover:bg-accent",
        item.inCall && isActive && "bg-green-400/[0.03] hover:bg-green-400/[0.05] dark:bg-green-400/[0.04] dark:hover:bg-green-400/[0.06]",
        item.activeCall && !(item.inCall && isActive) && "bg-[linear-gradient(155deg,transparent_30%,rgb(74_222_128/0.04)_55%,rgb(74_222_128/0.10)_80%,rgb(74_222_128/0.18)_100%)] hover:bg-[linear-gradient(155deg,transparent_25%,rgb(74_222_128/0.06)_55%,rgb(74_222_128/0.14)_80%,rgb(74_222_128/0.22)_100%)]"
      )}
    >
      {isActive && !item.inCall && (
        <GlideIndicator
          // Each module has its own menu: the mark doesn't travel between two of them.
          scope={pathname?.split('/')[1]}
          className="absolute inset-0 -z-10 rounded-md bg-sidebar-accent"
        />
      )}
      <SidebarMenuButton
        asChild
        isActive={isActive}
        className={cn(
          "flex-1 hover:bg-transparent",
          // The active fill is the gliding mark behind the row.
          isActive && !item.inCall && "data-[active=true]:bg-transparent",
          // On the open page of the call you're in, green replaces the grey active fill.
          item.inCall && isActive && "data-[active=true]:bg-green-400/[0.04] data-[active=true]:text-green-700 dark:data-[active=true]:bg-green-400/[0.05] dark:data-[active=true]:text-[color-mix(in_oklab,var(--color-green-400),var(--color-green-500))]",
          // Discord-style: shrink the title's available width while
          // the absolute-positioned dots button is on screen, so a
          // long channel name gets truncated earlier instead of
          // being covered. `pr-7` ≈ button (24px) + right offset.
          // `:has` keeps the padding while the dropdown is open
          // even after the cursor leaves the row.
          // SidebarMenuButton's base style includes `padding` in its
          // `transition-property` list — we override to exclude it so
          // the truncate snap is instant, not animated.
          item.actions && item.actions.length > 0 && !item.activeCall &&
            "transition-[width,height] group-hover/item:pr-7 group-has-[[data-state=open]]/item:pr-7",
        )}
      >
        <Link href={item.href} aria-current={isActive ? 'page' : undefined} onClick={() => {
          if (item.href.startsWith('/settings') && !pathname?.startsWith('/settings')) {
            sessionStorage.setItem('settings-return-url', pathname || '/');
          }
        }}>
          {item.iconStyle === 'colored-square' ? (
            <ColoredSquareIcon icon={Icon} color={item.iconColor} />
          ) : (
            <Icon className="h-4 w-4" />
          )}
          <span className={cn("truncate min-w-0", item.bold ? "font-semibold text-foreground" : "text-muted-foreground", item.inCall && isActive && "text-green-700 dark:text-[color-mix(in_oklab,var(--color-green-400),var(--color-green-500))]")}>{item.title}</span>
          {item.activeCall && (
            <Tooltip delayDuration={1000}>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={(e) => { e.preventDefault(); e.stopPropagation(); item.onJoinCall?.(); }}
                  aria-label={t.common.sidebarItemMenu.joinCall}
                  className="ml-auto -mr-[2px] text-green-500 hover:bg-green-500/15 p-[5px] rounded-md transition-colors h-auto w-auto"
                >
                  {item.activeCallType === 'video' ? <Video className="h-3.5 w-3.5" /> : <Phone className="h-3.5 w-3.5" fill="currentColor" />}
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4}>{t.common.sidebarItemMenu.joinCall}</TooltipContent>
            </Tooltip>
          )}
          {item.badge && <CountBadge count={item.badge} label={item.badgeLabel} title={item.badgeLabel} className={cn(!item.activeCall && "ml-auto")} />}
        </Link>
      </SidebarMenuButton>
      {item.actions && item.actions.length > 0 && !item.activeCall && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className={cn(
                "absolute right-1 top-1/2 -translate-y-1/2 h-6 w-6 transition-opacity opacity-0 group-hover/item:opacity-100 data-[state=open]:opacity-100 hover:bg-muted-foreground/10 rounded-sm z-10"
              )}
              aria-label={moreActionsLabel(item.title)}
              onClick={(e) => e.stopPropagation()}
            >
              <MoreVertical className="h-3 w-3" />
            </Button>
          </DropdownMenuTrigger>
          <ActionDropdownContent actions={item.actions} />
        </DropdownMenu>
      )}
      {hasContextMenu && <ColoredItemDropdown item={item} />}
    </div>
  );
}

function ChangeColorEntries({ item }: Readonly<{ item: MenuItemProps }>) {
  const { t } = useI18n();
  const tm = t.common.sidebarItemMenu;
  return (
    <>
      <ContextMenuSeparator />
      <ContextMenuSub>
        <ContextMenuSubTrigger className="gap-2">
          <Palette className="h-4 w-4" />
          {tm.changeColor}
        </ContextMenuSubTrigger>
        <ContextMenuSubContent className="w-48">
          <div className="grid grid-cols-4 gap-1 p-2">
            {coloredSquareColors.map((color) => (
              <Button
                key={color.value}
                variant="ghost"
                className={cn(
                  "w-8 h-8 rounded-md transition-transform hover:scale-110 p-0",
                  color.value,
                  item.iconColor === color.value && "ring-2 ring-offset-2 ring-primary"
                )}
                onClick={() => item.onChangeColor?.(color.value)}
                title={coloredSquareColorLabel(t.common.coloredSquare, color.label)}
              />
            ))}
          </div>
        </ContextMenuSubContent>
      </ContextMenuSub>
    </>
  );
}

function ChangeIconEntries({ item }: Readonly<{ item: MenuItemProps }>) {
  const { t } = useI18n();
  const tm = t.common.sidebarItemMenu;
  const Icon = item.icon;
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger className="gap-2">
        <ImageIcon className="h-4 w-4" />
        {tm.changeIcon}
      </ContextMenuSubTrigger>
      <ContextMenuSubContent className="w-56">
        <div className="grid grid-cols-5 gap-1 p-2">
          {coloredSquareIcons.map((iconOption) => {
            const IconComponent = iconOption.value;
            return (
              <Button
                key={iconOption.label}
                variant="ghost"
                size="icon"
                className={cn(
                  "w-8 h-8 rounded-md flex items-center justify-center transition-colors hover:bg-accent",
                  Icon === iconOption.value && "bg-accent ring-2 ring-primary"
                )}
                onClick={() => item.onChangeIcon?.(iconOption.value)}
                title={coloredSquareIconLabel(t.common.coloredSquare, iconOption.label)}
              >
                <IconComponent className="h-4 w-4" />
              </Button>
            );
          })}
        </div>
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}

/** The right-click menu of a colored-square item (exported for its test). */
export function ColoredItemContextContent({ item }: Readonly<{ item: MenuItemProps }>) {
  const { t } = useI18n();
  const tm = t.common.sidebarItemMenu;
  return (
    <ContextMenuContent className="w-56">
      {item.onRename && (
        <ContextMenuItem onClick={item.onRename} className="gap-2">
          <SquarePen className="h-4 w-4" />
          {tm.rename}
        </ContextMenuItem>
      )}
      {(item.onMoveUp || item.onMoveDown) && (
        <>
          <ContextMenuSeparator />
          {item.onMoveUp && (
            <ContextMenuItem onClick={item.onMoveUp} className="gap-2">
              <ArrowUp className="h-4 w-4" />
              {tm.moveUp}
            </ContextMenuItem>
          )}
          {item.onMoveDown && (
            <ContextMenuItem onClick={item.onMoveDown} className="gap-2">
              <ArrowDown className="h-4 w-4" />
              {tm.moveDown}
            </ContextMenuItem>
          )}
        </>
      )}
      {item.onRename && (item.onDuplicate || item.onImport || item.onExport) && (
        <ContextMenuSeparator />
      )}
      {item.onDuplicate && (
        <ContextMenuItem onClick={item.onDuplicate} className="gap-2">
          <Copy className="h-4 w-4" />
          {tm.duplicate}
        </ContextMenuItem>
      )}
      {(item.onImport || item.onExport) && (
        <>
          {item.onDuplicate && <ContextMenuSeparator />}
          {item.onImport && (
            <ContextMenuItem onClick={item.onImport} className="gap-2">
              <Upload className="h-4 w-4" />
              {tm.import}
            </ContextMenuItem>
          )}
          {item.onExport && (
            <ContextMenuItem onClick={item.onExport} className="gap-2">
              <Download className="h-4 w-4" />
              {tm.export}
            </ContextMenuItem>
          )}
        </>
      )}
      {hasExtraActions(item) && (
        <>
          {hasBuiltInEntries(item) && <ContextMenuSeparator />}
          {item.extraActions.map((action) => {
            const ActionIcon = action.icon;
            return (
              <ContextMenuItem key={action.label} onClick={action.onClick} className="gap-2">
                {ActionIcon && <ActionIcon className="h-4 w-4" />}
                {action.label}
              </ContextMenuItem>
            );
          })}
        </>
      )}
      {item.onChangeColor && <ChangeColorEntries item={item} />}
      {item.onChangeIcon && <ChangeIconEntries item={item} />}
      {item.onDelete && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem
            onClick={item.onDelete}
            className="gap-2 text-red-600 focus:text-red-600"
          >
            <Trash2 className="h-4 w-4 text-red-600" />
            {tm.delete}
          </ContextMenuItem>
        </>
      )}
    </ContextMenuContent>
  );
}

function ActionsContextContent({ actions }: Readonly<{ actions: ItemAction[] }>) {
  return (
    <ContextMenuContent>
      {actions.map((action, idx) => {
        const ActionIcon = action.icon;
        const isDelete = action.destructive === true;
        const needsSeparator = (isDelete || action.separatorBefore === true) && idx > 0;
        return (
          <React.Fragment key={action.label}>
            {needsSeparator && <ContextMenuSeparator />}
            <ContextMenuItem
              onClick={action.onClick}
              className={isDelete ? "gap-2 text-red-600 focus:text-red-600 focus:bg-red-600/10" : "gap-2"}
            >
              {ActionIcon && <ActionIcon className={cn("h-4 w-4", isDelete && "text-red-600")} />}
              {action.label}
            </ContextMenuItem>
          </React.Fragment>
        );
      })}
    </ContextMenuContent>
  );
}

function isItemActive(item: MenuItemProps, pathname: string, allMenuItems: MenuItemProps[]): boolean {
  // Exact match: pathname exactly equals href
  const isExactMatch = pathname === item.href;

  // Child route match: pathname starts with href + '/'
  // But only if no other menu item with a MORE SPECIFIC (longer) path matches
  // This allows /commerce/products to match /commerce/products/add
  // But prevents /commerce from matching /commerce/products
  const isChildRoute = !!pathname?.startsWith(item.href + '/') &&
    !allMenuItems.some(otherItem =>
      otherItem.href !== item.href &&
      otherItem.href.length > item.href.length && // Only consider more specific routes
      (pathname === otherItem.href || pathname?.startsWith(otherItem.href + '/'))
    );

  return item.isActive ?? (isExactMatch || isChildRoute);
}

/** Whether a colored-square item gets the ⋮ and right-click menus (exported for its test). */
export function hasColoredContextMenu(item: MenuItemProps): boolean {
  return item.iconStyle === 'colored-square' &&
    !!(item.onDelete || item.onDuplicate || item.onChangeColor || item.onChangeIcon || item.onImport || item.onExport || item.onRename || hasExtraActions(item));
}

function hasExtraActions(item: MenuItemProps): item is MenuItemProps & { extraActions: ItemAction[] } {
  return !!item.extraActions && item.extraActions.length > 0;
}

/** Whether a colored item's menu shows any built-in entry above its extra actions. */
function hasBuiltInEntries(item: MenuItemProps): boolean {
  return !!(item.onRename || item.onMoveUp || item.onMoveDown || item.onDuplicate || item.onExport || item.onImport);
}

/**
 * The drag-and-drop wrapper of a reorderable row. A component of its own, not
 * one made while rendering: that would be a new type every time and rebuild
 * the rows on each render, cutting off whatever was animating in them.
 */
function MaybeSortable({ id, sortable, children }: Readonly<{ id: string; sortable: boolean; children: React.ReactNode }>) {
  return sortable ? <SortableSidebarItem id={id}>{children}</SortableSidebarItem> : <>{children}</>;
}

function renderSidebarItem(
  item: MenuItemProps,
  isDraggable: boolean,
  pathname: string,
  allMenuItems: MenuItemProps[],
): React.ReactNode {
  const isActive = isItemActive(item, pathname, allMenuItems);

  // Check if item has sub-items
  const hasSubItems = item.subItems && item.subItems.length > 0;

  if (hasSubItems) {
    return (
      <MaybeSortable key={item.href} id={item.href} sortable={isDraggable}>
      <SidebarItemWithSubItems item={item} pathname={pathname} isActive={isActive} />
      </MaybeSortable>
    );
  }

  // Regular item without sub-items
  const hasContextMenu = hasColoredContextMenu(item);
  const hasActionsContextMenu = !hasContextMenu && item.actions && item.actions.length > 0;

  const itemContent = (
    <SidebarItemContent item={item} isActive={isActive} pathname={pathname} hasContextMenu={hasContextMenu} />
  );

  if (hasContextMenu) {
    return (
      <MaybeSortable key={item.href} id={item.href} sortable={isDraggable}>
      <SidebarMenuItem>
        <ContextMenu>
          <ContextMenuTrigger asChild>
            {itemContent}
          </ContextMenuTrigger>
          <ColoredItemContextContent item={item} />
        </ContextMenu>
      </SidebarMenuItem>
      </MaybeSortable>
    );
  }

  if (hasActionsContextMenu) {
    return (
      <MaybeSortable key={item.href} id={item.href} sortable={isDraggable}>
      <SidebarMenuItem>
        <ContextMenu>
          <ContextMenuTrigger asChild>
            {itemContent}
          </ContextMenuTrigger>
          <ActionsContextContent actions={item.actions!} />
        </ContextMenu>
      </SidebarMenuItem>
      </MaybeSortable>
    );
  }

  return (
    <MaybeSortable key={item.href} id={item.href} sortable={isDraggable}>
    <SidebarMenuItem>
      {itemContent}
    </SidebarMenuItem>
    </MaybeSortable>
  );
}

function renderGroupItems(
  group: MenuGroupProps,
  pathname: string,
  allMenuItems: MenuItemProps[],
): React.ReactNode {
  const isDraggable = !!(group.draggable && group.onReorder);
  const itemsContent = group.items.map((item) => renderSidebarItem(item, isDraggable, pathname, allMenuItems));

  return isDraggable ? (
    <SortableContext items={group.items.map(i => i.href)} strategy={verticalListSortingStrategy}>
      {itemsContent}
    </SortableContext>
  ) : itemsContent;
}

interface SidebarMenuGroupProps {
  group: MenuGroupProps;
  pathname: string;
  allMenuItems: MenuItemProps[];
}

function SidebarMenuGroup({ group, pathname, allMenuItems }: Readonly<SidebarMenuGroupProps>) {
  const { t, format } = useI18n();
  return (
    // The same panel tone as the sidebar's inner surface, so the pinned group shows no band of its own.
    <SidebarGroup
      className={cn(
        group.sticky && 'sticky top-0 z-10 bg-[var(--shell-sidebar)]',
        // Custom content that renders nothing (a switcher with nothing to switch) leaves no gap above the menu.
        group.customContent && !group.group && 'has-[>[data-sidebar=group-content]:empty]:hidden',
      )}
    >
      <SidebarGroupHeader group={group} />
      <SidebarGroupContent>
        {group.customContent ? (
          group.customContent
        ) : (
          <SidebarMenu>
            {group.items.length === 0 && group.loading && !group.collapsed && (
              <>
                <SidebarMenuItem>
                  <SidebarMenuSkeleton showIcon />
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuSkeleton showIcon />
                </SidebarMenuItem>
              </>
            )}
            {group.items.length === 0 && group.onAdd && !group.collapsed && !group.loading && (
              <SidebarMenuItem>
                <Button
                  variant="ghost"
                  onClick={group.onAdd}
                  className="flex items-center justify-center gap-2 w-full px-3 py-2 text-xs text-muted-foreground hover:text-foreground border border-dashed border-gray-300 dark:border-border hover:border-gray-400 dark:hover:border-gray-500 rounded-md transition-colors h-auto"
                >
                  <Plus className="h-4 w-4" />
                  <span>{group.addLabel ?? format(t.common.sidebarItemMenu.addToGroup, { group: group.group?.toLowerCase().replace(/s$/, '') ?? '' })}</span>
                </Button>
              </SidebarMenuItem>
            )}
            {renderGroupItems(group, pathname, allMenuItems)}
          </SidebarMenu>
        )}
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

/**
 * What dnd-kit's live region says while a row is dragged. Its defaults read out
 * the raw ids ("Draggable item /weldchat/ch_… was dropped over droppable area
 * …"); these name the rows and groups instead. Rows only move by pointer here.
 */
function useSidebarDndAccessibility(menuItems: MenuGroupProps[]) {
  const { t, format } = useI18n();
  return React.useMemo(() => {
    const tm = t.common.sidebarItemMenu;
    const names = new Map<string, string>();
    for (const group of menuItems) {
      if (group.groupKey) names.set(`dropzone:${group.groupKey}`, group.group);
      for (const item of group.items) names.set(item.href, item.title);
    }
    const name = (id: UniqueIdentifier) => names.get(String(id)) ?? '';
    const announcements: Announcements = {
      onDragStart: ({ active }) => format(tm.dragStart, { item: name(active.id) }),
      onDragOver: ({ active, over }) =>
        over ? format(tm.dragOver, { item: name(active.id), target: name(over.id) }) : undefined,
      onDragEnd: ({ active, over }) =>
        over
          ? format(tm.dragEnd, { item: name(active.id), target: name(over.id) })
          : format(tm.dragCancel, { item: name(active.id) }),
      onDragCancel: ({ active }) => format(tm.dragCancel, { item: name(active.id) }),
    };
    return { announcements, screenReaderInstructions: { draggable: tm.dragInstructions } };
  }, [menuItems, t, format]);
}

export function AppSidebarLayout({
  appName,
  appIcon: AppIcon,
  appLogo,
  appBeta,
  menuItems,
  workspaceSwitcher,
  bottomContent,
  footer,
  user,
  currentWorkspace,
  workspaces,
  onWorkspaceSwitch,
  onWorkspaceCreate,
  currentEmailAccount,
  emailAccounts,
  onEmailAccountSwitch,
  onEmailAccountAdd,
  defaultEmailAccountId,
  onSetDefaultEmailAccount,
  setDefaultLabel,
  defaultLabel,
  showBackButton,
  onBack,
  hideScrollbar = true,
  ...props
}: Readonly<AppSidebarLayoutProps>) {
  const pathname = useMenuPathname()
  const { state } = useSidebar()
  const { openSettings } = useSettings()
  const isMobile = useIsMobile()
  const { resolvedTheme } = useTheme()
  const isDark = resolvedTheme === "dark"
  const { signOut } = useAuth()
  const presence = usePresenceMaybe()

  // Edition flags (4.F3): without billing the credit balance stays hidden
  // (open decision 14).
  const billingAvailable = isFeatureAvailable("billing")

  // Track whether the sidebar content actually overflows (i.e. can scroll).
  // Only relevant when the scrollbar is visible (hideScrollbar=false, e.g.
  // WeldChat): when scrollable we drop the groups' 8px right padding to 0 so
  // the content sits flush against the scrollbar; otherwise it stays at 8px.
  const scrollContentRef = React.useRef<HTMLDivElement | null>(null)
  const [isScrollable, setIsScrollable] = React.useState(false)
  React.useEffect(() => {
    if (hideScrollbar) {
      setIsScrollable(false)
      return
    }
    const el = scrollContentRef.current
    if (!el) return
    const measure = () => {
      setIsScrollable(el.scrollHeight > el.clientHeight)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    const mo = new MutationObserver(measure)
    mo.observe(el, { childList: true, subtree: true, attributes: true })
    window.addEventListener("resize", measure)
    return () => {
      ro.disconnect()
      mo.disconnect()
      window.removeEventListener("resize", measure)
    }
  }, [hideScrollbar, menuItems, state])

  // Keep the current page's item in view. On a short window the footer
  // (credits, partner link, user) leaves little room for the list, and an
  // item added at the bottom (a new pipeline or list, which also becomes the
  // current page) would otherwise sit below the fold until the user scrolls.
  // Keyed on the item hrefs, not `menuItems` itself: hosts rebuild that array
  // on every render, and re-running on each render would yank the list back to
  // the active item whenever the user had scrolled away. The key still changes
  // when an item is added, so the new item is found once it has rendered.
  const menuItemsKey = menuItems.map((g) => g.items.map((i) => i.href).join(",")).join("|")
  React.useEffect(() => {
    const el = scrollContentRef.current
    if (!el) return
    const active = el.querySelector<HTMLElement>('[data-active="true"]')
    active?.scrollIntoView({ block: "nearest" })
  }, [pathname, menuItemsKey])

  // Drag-and-drop sensors for sidebar reordering
  const dndSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } })
  );
  const dndAccessibility = useSidebarDndAccessibility(menuItems);

  /**
   * Cross-group drag-end handler. Activated when any group has both `groupKey` and
   * `onCrossGroupDrop` defined. Handles within-group reorder OR cross-group move.
   */
  const handleGlobalDragEnd = useCallback((event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const activeId = String(active.id);
    const overId = String(over.id);

    const fromGroup = menuItems.find((g) => g.items.some((i) => i.href === activeId));
    if (!fromGroup) return;

    const toGroup = menuItems.find(
      (g) =>
        g.items.some((i) => i.href === overId) ||
        (g.groupKey && overId === `dropzone:${g.groupKey}`),
    );
    if (!toGroup) return;

    if (fromGroup === toGroup) {
      if (!fromGroup.onReorder) return;
      const oldIdx = fromGroup.items.findIndex((i) => i.href === activeId);
      const newIdx = fromGroup.items.findIndex((i) => i.href === overId);
      if (oldIdx === -1 || newIdx === -1) return;
      fromGroup.onReorder(arrayMove(fromGroup.items, oldIdx, newIdx));
      return;
    }

    if (!fromGroup.onCrossGroupDrop || !fromGroup.groupKey || !toGroup.groupKey) return;
    const draggedItem = fromGroup.items.find((i) => i.href === activeId);
    if (!draggedItem?.id) return;
    fromGroup.onCrossGroupDrop(draggedItem.id, fromGroup.groupKey, toGroup.groupKey);
  }, [menuItems]);

  // Get actions only - this hook is stable and won't cause re-renders
  const mobileNavActions = useMobileNavActions()

  // Register module info with mobile nav context on mount
  useEffect(() => {
    mobileNavActions.setModuleInfo({ name: appName, icon: AppIcon, logo: appLogo, hideIconOnMobile: showBackButton })

    // Cleanup on unmount
    return () => {
      mobileNavActions.setModuleMenuItems([])
      mobileNavActions.setModuleInfo(null)
    }
  }, [appName, AppIcon, appLogo, showBackButton, mobileNavActions])

  // Register menu items with mobile nav context - runs whenever menuItems change
  useEffect(() => {
    mobileNavActions.setModuleMenuItems(menuItems)
  }, [menuItems, mobileNavActions])

  // Standardized handlers
  const handleSignOut = () => {
    signOut({ redirectUrl: '/auth/login' });
  };

  const handleSettings = () => {
    openSettings();
  };

  // On mobile, render a minimal hidden sidebar to maintain context for customContent components
  // The actual mobile navigation is handled by MobileSidebar
  // NOTE: We don't return early here to avoid React hooks order issues during client-side navigation
  // Instead we conditionally render different content within the same component tree

  return (
    <Sidebar
      collapsible={isMobile ? "none" : "offcanvas"}
      className={cn(
        isMobile ? "hidden" : "left-15",
        // The module sidebar runs the full height, flush against the rail on
        // its left and the page content on its right. The inner surface gets
        // the panel tone and a left border against the rail; the content's
        // left border is the divider on the other side, so the container's
        // own right border is dropped.
        !isMobile &&
          "group-data-[side=left]:!border-r-0 [&_[data-slot=sidebar-inner]]:!bg-[var(--shell-sidebar)] [&_[data-slot=sidebar-inner]]:border-l [&_[data-slot=sidebar-inner]]:border-border",
      )}
      {...props}
    >
      <SidebarHeader className="pb-2.5">
        <div className="flex flex-col gap-1 px-2 pt-2 pb-0">
          {/* No padding of its own: the header's 8px and this column's 8px
              put the logo 16px in, in line with the menu icons below. */}
          <div className={cn(
            "flex items-center gap-2",
            state === "collapsed" && "justify-center"
          )}>
            <SidebarBrand
              showBackButton={showBackButton}
              onBack={onBack}
              appLogo={appLogo}
              AppIcon={AppIcon}
              appName={appName}
              appBeta={appBeta}
              state={state}
              isDark={isDark}
            />
          </div>
          {workspaceSwitcher && state === "expanded" && (
            <div className="px-2">
              {workspaceSwitcher}
            </div>
          )}
        </div>
      </SidebarHeader>
      <SidebarContent
        ref={scrollContentRef}
        data-glide
        className={cn(
          "isolate overflow-x-hidden",
          hideScrollbar
            ? "[&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]"
            // Hover-only scrollbar (WeldChat). See `.sidebar-hover-scrollbar`
            // in globals.css — invisible by default, fades in on hover, no
            // gutter reserved so content uses the full sidebar width.
            : "sidebar-hover-scrollbar",
          isScrollable && "[&_[data-sidebar=group]]:pr-0",
          // A sticky group covers the top of the scroll area: keep a focused or
          // scrolled-to item below it (WCAG 2.4.11).
          menuItems.some((group) => group.sticky) && "scroll-pt-16"
        )}
      >
        <DndContext sensors={dndSensors} collisionDetection={closestCenter} onDragEnd={handleGlobalDragEnd} accessibility={dndAccessibility}>
        {menuItems.map((group, groupIndex) => {
          // Flatten all menu items across all groups for matching logic
          const allMenuItems = menuItems.flatMap(g => g.items);

          return (
            <SidebarMenuGroup
              key={group.groupKey ?? `${group.group}:${groupIndex}`}
              group={group}
              pathname={pathname}
              allMenuItems={allMenuItems}
            />
          );
        })}
        </DndContext>
      </SidebarContent>
      {bottomContent}
      {/* No padding: the user button fills the footer edge to edge, with
          square corners on its hover and open highlight. Its side padding is
          16px, the sidebar content's 8px group padding plus 8px item
          padding, so the avatar lines up with the menu icons above and the
          chevron with their right edge; 12px top and bottom. */}
      <SidebarFooter
        suppressHydrationWarning
        className="border-t border-border p-0 [&_[data-slot=dropdown-menu-trigger]]:rounded-none [&_[data-slot=dropdown-menu-trigger]]:px-4 [&_[data-slot=dropdown-menu-trigger]]:py-3"
      >
        {billingAvailable && <ResourceUsage collapsed={state === "collapsed"} />}
        <PartnerPortalLink collapsed={state === "collapsed"} />
        {user && (
          <SidebarUserMenu
            user={user}
            currentWorkspace={currentWorkspace}
            workspaces={workspaces}
            onWorkspaceSwitch={onWorkspaceSwitch}
            onWorkspaceCreate={onWorkspaceCreate}
            currentEmailAccount={currentEmailAccount}
            emailAccounts={emailAccounts}
            onEmailAccountSwitch={onEmailAccountSwitch}
            onEmailAccountAdd={onEmailAccountAdd}
            defaultEmailAccountId={defaultEmailAccountId}
            onSetDefaultEmailAccount={onSetDefaultEmailAccount}
            setDefaultLabel={setDefaultLabel}
            defaultLabel={defaultLabel}
            onSignOut={handleSignOut}
            onSettings={handleSettings}
            collapsed={state === "collapsed"}
            presence={presence && isModuleOffered("chat") ? { myStatus: presence.myStatus, setMyStatus: presence.setMyStatus } : undefined}
          />
        )}
        {footer}
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
