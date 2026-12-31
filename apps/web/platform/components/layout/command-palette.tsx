/**
 * Centered command palette.
 *
 * Cmd/Ctrl+K (and the header search button) opens a dialog in the middle of
 * the screen. The empty state is commands — go to an app, create in the
 * current app, switch theme — not a dump of companies and people. Typing
 * filters every command (Create actions of all installed apps, their pages,
 * settings), and a query of two or more characters also searches records of
 * every type the member may read, grouped by type.
 * Create company and Create person open the CRM quick-add dialogs; every other
 * Create action links to the owning app's page, which starts its own flow.
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { toPublicPath } from '@/lib/workspace-url-rewrite';
import { useOrganization, useAuth } from '@/lib/auth';
import { checkAppPermission } from '@weldsuite/permissions';
import { usePermissions } from '@weldsuite/permissions/react';
import { ArrowRight, BookOpen, Loader2, Search } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import { isWeldbooksHrefVisible } from '@/lib/weldbooks/jurisdiction-menu';
import { useCurrentJurisdiction } from '@/lib/weldbooks/use-jurisdiction';
import { usePathname, useRouter } from '@/lib/router';
import { appFromPathname } from '@/lib/apps/current-app';
import { stripWorkspacePrefix } from '@/lib/workspace-url';
import { isHrefOffered } from '@/lib/edition-routes';
import { usePersonalWorkspace } from '@/hooks/use-personal-workspace';
import { useInstalledApps } from '@/hooks/use-installed-apps';
import { useGlobalSearch } from '@/hooks/queries/use-global-search-queries';
import { useTheme } from '@/hooks/use-theme';
import { isKnowAssistantAiAvailable } from '@/hooks/queries/use-know-assistant-queries';
import { WELDAGENT_RAIL_CODE } from '@/lib/apps/rail-apps';
import { SidebarAppIcon } from '@/components/app-sidebar-client';
import { isDesktop } from '@/lib/desktop';
import { RESULT_TYPE_ICON, resultTypeLabel } from '@/lib/search/result-types';
import { paletteRecordGroups, paletteRecordTarget } from '@/lib/search/palette-records';
import { booksSearchTypes, mergeSearchGroups } from '@/lib/search/books-search-types';
import { pushRecent } from '@/lib/search/recents';
import { getRecentCommands, pushRecentCommand, resolveRecentCommands, type RecentCommand } from '@/lib/search/command-recents';
import { paletteIntlLocale, paletteItemDetail } from '@/lib/search/palette-result-details';
import { useEntitySheet } from '@/components/entity-sheet';
import { useObjectPanel } from '@/components/object-panel';
import { QuickAddCompanyDialog } from '@/app/weldcrm/companies/components/quick-add-company-dialog';
import { QuickAddPersonDialog } from '@/app/weldcrm/people/components/quick-add-person-dialog';
import { Kbd } from '@weldsuite/ui/components/kbd';
import { shortcutKeyLabels } from '@weldsuite/ui/lib/shortcut';
import { HOTKEYS, bindingKeys, matchesHotkey } from '@/lib/hotkeys/registry';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@weldsuite/ui/components/command';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import type { SearchResultItem } from '@weldsuite/app-api-client/schemas/search';
import {
  actionCommands,
  agentNavigationCommands,
  extraNavigationCommands,
  navigationCommandsForApps,
  pagesForModule,
  settingsCommands,
  visibleCommands,
  type PaletteCommand,
  type PaletteGroup,
  type InstalledAppRef,
  type PaletteIcon,
} from './palette-commands';

type Listener = () => void;

let paletteOpen = false;
/** What was typed to open it (the new tab page); the palette starts with it. */
let initialQuery = '';
const paletteListeners = new Set<Listener>();

function emitPalette() {
  for (const listener of paletteListeners) listener();
}

export function subscribeCommandPalette(listener: Listener) {
  paletteListeners.add(listener);
  return () => {
    paletteListeners.delete(listener);
  };
}

export function getCommandPaletteOpen() {
  return paletteOpen;
}

export function setCommandPaletteOpen(next: boolean) {
  if (paletteOpen === next) return;
  paletteOpen = next;
  emitPalette();
}

export function openCommandPalette(query = '') {
  initialQuery = query;
  setCommandPaletteOpen(true);
}

export function toggleCommandPalette() {
  setCommandPaletteOpen(!paletteOpen);
}

function useCommandPaletteOpen() {
  return useSyncExternalStore(subscribeCommandPalette, getCommandPaletteOpen, () => false);
}

export function CommandPaletteTrigger({ className }: { className?: string }) {
  const { t } = useI18n();
  const open = useCommandPaletteOpen();
  const label = t.sweep.shared.commandPalette.placeholder;

  return (
    <button
      type="button"
      data-testid="cmdk-trigger"
      aria-label={label}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={() => openCommandPalette()}
      className={
        className ??
        // On a narrow header only the magnifier, so the page's name keeps its place.
        'flex h-9 w-full items-center justify-center gap-2 rounded-[10px] border border-input bg-transparent text-sm text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground @min-[900px]:justify-start @min-[900px]:px-3'
      }
    >
      <Search className="h-4 w-4 shrink-0" />
      <span className={cn('min-w-0 flex-1 truncate text-left', !className && '@max-[900px]:hidden')}>{label}</span>
      <span className={cn('flex items-center gap-0.5', !className && '@max-[900px]:hidden')}>
        {shortcutKeyLabels(bindingKeys(HOTKEYS.openCommandPalette.binding)).map((label) =>
          label === '⌘' ? (
            <Kbd key={label} className="text-base flex items-center justify-center pt-0.5">{label}</Kbd>
          ) : (
            <Kbd key={label} className="text-[10px] flex items-center justify-center">{label}</Kbd>
          ),
        )}
      </span>
    </button>
  );
}

/** An app's logo at the size of a command's icon, the one the rail shows. */
const appLogoIcons = new Map<string, PaletteIcon>();
function appLogoIcon({ appCode, appType, icon }: InstalledAppRef): PaletteIcon {
  const key = `${appType ?? 'system'}:${appCode}:${icon ?? ''}`;
  let Logo = appLogoIcons.get(key);
  if (!Logo) {
    Logo = function AppLogoIcon({ className }) {
      return (
        <span
          aria-hidden="true"
          className={cn('flex size-4 shrink-0 items-center justify-center [&_img]:size-4 [&_svg]:size-4', className)}
        >
          <SidebarAppIcon appCode={appCode} name="" appType={appType} icon={icon} />
        </span>
      );
    };
    appLogoIcons.set(key, Logo);
  }
  return Logo;
}

const GROUP_ORDER: PaletteGroup[] = ['actions', 'navigation', 'settings'];

export function CommandPalette() {
  const { t } = useI18n();
  const open = useCommandPaletteOpen();
  const [query, setQuery] = useState('');
  const router = useRouter();
  const { organization } = useOrganization();
  const workspaceId = organization?.id ?? null;
  const { signOut } = useAuth();
  const pathname = usePathname();
  const permissions = usePermissions();
  const { data: installedApps = [] } = useInstalledApps();
  const { resolvedTheme, setTheme } = useTheme();
  const personal = usePersonalWorkspace();
  const { open: openEntitySheet } = useEntitySheet();
  const { open: openObjectPanel } = useObjectPanel();
  const newTabRef = useRef(false);
  const [createTarget, setCreateTarget] = useState<'company' | 'person' | null>(null);
  const copy = t.sweep.shared.commandPalette;
  const intlLocale = paletteIntlLocale();

  const [recents, setRecents] = useState<RecentCommand[]>([]);
  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    if (initialQuery) setQuery(initialQuery);
    initialQuery = '';
    setRecents(getRecentCommands(workspaceId));
  }, [open, workspaceId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // A focused editor that uses the key itself (⌘K inserts a link in WeldDocs) has handled it already.
      if (event.repeat || event.defaultPrevented || !matchesHotkey(event, HOTKEYS.openCommandPalette)) return;
      event.preventDefault();
      toggleCommandPalette();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const trimmed = query.trim();
  const usual = useGlobalSearch(query, {
    enabled: open && trimmed.length >= 2,
    limit: 3,
  });

  const theme = resolvedTheme === 'dark' ? 'dark' : 'light';
  const installed = installedApps.map((app) => ({
    appCode: app.appCode,
    name: app.name,
    appType: app.appType,
    icon: app.icon,
  }));
  const installedCodes = new Set(installed.map((app) => app.appCode));
  // Bank lines, contacts and inbox documents are searched only when a request names them.
  const booksTypes = booksSearchTypes(installedCodes.has('weldbooks'));
  const books = useGlobalSearch(query, {
    enabled: open && trimmed.length >= 2 && booksTypes.length > 0,
    limit: 3,
    types: booksTypes,
  });
  const isFetching = usual.isFetching || books.isFetching;
  const isPlaceholderData = usual.isPlaceholderData || books.isPlaceholderData;
  const appNames = new Map(installed.map((app) => [app.appCode, app.name]));
  appNames.set('agents', t.navigation.aiAgents);
  const currentApp = appFromPathname(stripWorkspacePrefix(pathname ?? '/'));
  // In the app the command opens (not the one the member is in), the same
  // check its pages and API run. Without an app: allowed in any app.
  const canSee = (permission: string | undefined, app?: string | null) => {
    if (!permission) return true;
    if (permissions.isLoading) return false;
    if (permissions.isOwner) return true;
    const subject = { permissions: permissions.permissions, denies: permissions.denies };
    return checkAppPermission(subject, permission, permissions.appEnforced ? (app ?? null) : null).allowed;
  };
  // WeldBooks pages follow the selected entity's country, like its sidebar does.
  const {
    features: weldbooksFeatures,
    isResolved: weldbooksResolved,
    isError: weldbooksError,
  } = useCurrentJurisdiction({ enabled: installedCodes.has('weldbooks') });
  const weldbooksKnown = weldbooksResolved && !weldbooksError;
  const pagesFor = (code: string) =>
    pagesForModule(
      code,
      t,
      code === 'weldbooks'
        ? {
            isHrefVisible: (href) =>
              isWeldbooksHrefVisible(href, { known: weldbooksKnown, features: weldbooksFeatures }),
          }
        : {},
    );

  const allCommands = [
    ...actionCommands(t, theme, {
      canSee,
      installedCodes,
      currentApp,
      appName: (code) => appNames.get(code),
    }),
    ...extraNavigationCommands(t),
    ...navigationCommandsForApps(installed, pagesFor, appLogoIcon, canSee),
    ...agentNavigationCommands(t, appLogoIcon({ appCode: WELDAGENT_RAIL_CODE, name: t.navigation.aiAgents })),
    ...settingsCommands(t, installedCodes, {
      includeDesktop: isDesktop(),
      canManageObjects: canSee('weldobjects:manage'),
      personal,
    }),
  ];
  const commands = visibleCommands(allCommands, query);

  const byGroup = (group: PaletteGroup) => commands.filter((command) => command.group === group);

  // Grouped by type in the API's order; a type this edition doesn't serve is left out.
  const recordGroups = !isPlaceholderData && trimmed.length >= 2
    ? paletteRecordGroups(
        mergeSearchGroups(usual.data?.data, books.data?.data).map((group) => ({ ...group, items: group.items.filter((item) => isHrefOffered(item.url)) })),
      )
    : [];
  const hasRecords = recordGroups.length > 0;

  const showSearching = trimmed.length >= 2 && isFetching && !hasRecords;
  const searchFailed = trimmed.length >= 2 && !isFetching && (usual.isError || books.isError);
  // What no command or record answers, the pages may: the assistant answers with where it is written.
  const asksPages = trimmed.length >= 4 && installedCodes.has('weldknow') && isKnowAssistantAiAvailable() && canSee('knowledge:read', 'weldknow');
  const showEmpty = !asksPages && commands.length === 0 && !hasRecords && !showSearching && !searchFailed && trimmed.length > 0;
  const showRecents = trimmed.length === 0 && recents.length > 0;

  const close = useCallback(() => {
    setQuery('');
    setCommandPaletteOpen(false);
  }, []);

  const captureClickIntent = useCallback((event: ReactMouseEvent | ReactKeyboardEvent) => {
    if ('button' in event) {
      newTabRef.current = event.metaKey || event.ctrlKey || event.shiftKey || event.button === 1;
    } else {
      newTabRef.current = event.metaKey || event.ctrlKey || event.shiftKey;
    }
  }, []);

  const goTo = useCallback(
    (href: string, recent?: Omit<RecentCommand, 'ts'>) => {
      const newTab = newTabRef.current;
      newTabRef.current = false;
      if (recent) pushRecentCommand(workspaceId, recent);
      close();
      if (newTab) {
        window.open(toPublicPath(href), '_blank', 'noopener');
        return;
      }
      router.push(href);
    },
    [workspaceId, router, close],
  );

  const runCommand = useCallback(
    (command: PaletteCommand) => {
      if (command.run === 'toggle-theme') {
        setTheme(theme === 'dark' ? 'light' : 'dark');
        close();
        return;
      }
      if (command.run === 'sign-out') {
        close();
        void signOut({ redirectUrl: '/auth/login' });
        return;
      }
      if (command.run === 'create-company' || command.run === 'create-person') {
        close();
        setCreateTarget(command.run === 'create-company' ? 'company' : 'person');
        return;
      }
      if (!command.href) return;
      goTo(command.href, {
        id: command.id,
        title: command.title,
        subtitle: command.subtitle,
        href: command.href,
      });
    },
    [theme, setTheme, signOut, close, goTo],
  );

  const goToRecord = useCallback(
    (item: SearchResultItem) => {
      const target = paletteRecordTarget(item);
      const href = target.href;
      pushRecent(workspaceId, {
        id: item.id,
        type: item.type,
        title: item.title,
        subtitle: item.subtitle ?? null,
        url: href,
      });
      const newTab = newTabRef.current;
      newTabRef.current = false;
      close();
      if (newTab) {
        window.open(toPublicPath(href), '_blank', 'noopener');
        return;
      }
      if (target.kind === 'panel') {
        openObjectPanel(target.panel);
      } else if (target.kind === 'sheet') {
        openEntitySheet(target.type, target.id);
      } else {
        router.push(target.href);
      }
    },
    [workspaceId, close, openEntitySheet, openObjectPanel, router],
  );

  const groupLabel: Record<PaletteGroup, string> = {
    actions: copy.actions,
    navigation: copy.goTo,
    settings: t.sweep.shared.settings,
  };

  return (
    <>
    <Dialog open={open} onOpenChange={(next) => (next ? setCommandPaletteOpen(true) : close())}>
      <DialogContent
        data-testid="command-palette"
        showCloseButton={false}
        // Held at the top, not centred: the list shrinks while typing, and the field must not move with it.
        className="top-[max(1rem,15vh)] left-[50%] w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl"
      >
        <DialogTitle className="sr-only">{copy.title}</DialogTitle>
        <DialogDescription className="sr-only">{copy.description}</DialogDescription>
        <Command shouldFilter={false} loop>
          <CommandInput
            autoFocus
            data-testid="cmdk-input"
            placeholder={copy.placeholder}
            value={query}
            onValueChange={setQuery}
          />
          <CommandList className="max-h-[min(420px,50vh)]">
            {showEmpty && <CommandEmpty>{t.sweep.shared.noResultsFound}</CommandEmpty>}

            {showRecents && (
              <CommandGroup heading={t.sweep.shared.recent}>
                {resolveRecentCommands(recents, allCommands).map((recent) => (
                  <CommandItem
                    key={recent.id}
                    value={`recent:${recent.id}`}
                    onMouseDown={captureClickIntent}
                    onAuxClick={captureClickIntent}
                    onKeyDown={captureClickIntent}
                    onSelect={() =>
                      goTo(recent.href, {
                        id: recent.id,
                        title: recent.title,
                        subtitle: recent.subtitle,
                        href: recent.href,
                      })
                    }
                  >
                    <ArrowRight className="text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{recent.title}</span>
                    {recent.subtitle && (
                      <span className="ml-auto truncate text-xs text-muted-foreground">{recent.subtitle}</span>
                    )}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            {GROUP_ORDER.map((group) => {
              const items = byGroup(group);
              if (items.length === 0) return null;
              return (
                <CommandGroup key={group} heading={groupLabel[group]}>
                  {items.map((command) => {
                    const Icon = command.icon;
                    return (
                      <CommandItem
                        key={command.id}
                        value={command.id}
                        onMouseDown={captureClickIntent}
                        onAuxClick={captureClickIntent}
                        onKeyDown={captureClickIntent}
                        onSelect={() => runCommand(command)}
                      >
                        <Icon className="text-muted-foreground" />
                        <span className="min-w-0 flex-1 truncate">{command.title}</span>
                        {command.subtitle && (
                          <span className="ml-auto max-w-[45%] truncate pl-3 text-xs text-muted-foreground">
                            {command.subtitle}
                          </span>
                        )}
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              );
            })}

            {recordGroups.map((group) => {
              const Icon = RESULT_TYPE_ICON[group.type] ?? Search;
              return (
                <CommandGroup key={`records:${group.type}`} heading={resultTypeLabel(t, group.type)}>
                  {group.items.map((item) => {
                    const detail = paletteItemDetail(item, t, intlLocale);
                    return (
                    <CommandItem
                      key={`${item.type}-${item.id}`}
                      value={`record ${item.type} ${item.id}`}
                      onMouseDown={captureClickIntent}
                      onAuxClick={captureClickIntent}
                      onKeyDown={captureClickIntent}
                      onSelect={() => goToRecord(item)}
                    >
                      <Icon className="text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">{item.title}</span>
                      {detail && (
                        <span className="ml-auto max-w-[45%] truncate pl-3 text-xs text-muted-foreground">
                          {detail}
                        </span>
                      )}
                    </CommandItem>
                    );
                  })}
                </CommandGroup>
              );
            })}

            {asksPages && (
              <CommandGroup heading={appNames.get('weldknow') ?? 'WeldKnow'}>
                <CommandItem
                  value="ask-pages"
                  onMouseDown={captureClickIntent}
                  onAuxClick={captureClickIntent}
                  onKeyDown={captureClickIntent}
                  onSelect={() => goTo(`/weldknow?ask=${encodeURIComponent(trimmed)}`)}
                >
                  <BookOpen className="text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">
                    {t.weldknowAssistant.menu.askPages.replace('{question}', () => trimmed)}
                  </span>
                </CommandItem>
              </CommandGroup>
            )}

            {searchFailed && (
              <div role="alert" className="flex flex-col items-center gap-3 px-6 py-6 text-center text-sm">
                <p>{t.common.searchFailed}</p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (usual.isError) void usual.refetch();
                    if (books.isError) void books.refetch();
                  }}
                >
                  {t.common.actions.retry}
                </Button>
              </div>
            )}

            {showSearching && (
              <div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                {t.sweep.shared.searching}
              </div>
            )}
          </CommandList>
        </Command>
        <div className="flex items-center gap-4 border-t px-3 py-2 text-xs text-muted-foreground">
          <span className="flex items-center gap-1">
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd>
            {copy.navigate}
          </span>
          <span className="flex items-center gap-1">
            <Kbd>↵</Kbd>
            {copy.select}
          </span>
          <span className="flex items-center gap-1">
            {/* i18n-ignore: key cap label */}
            <Kbd>esc</Kbd>
            {copy.close}
          </span>
        </div>
      </DialogContent>
    </Dialog>
    <QuickAddCompanyDialog
      open={createTarget === 'company'}
      onOpenChange={(next) => {
        if (!next) setCreateTarget(null);
      }}
      onCreated={(company) => {
        openObjectPanel({ type: 'company', id: company.id });
      }}
    />
    <QuickAddPersonDialog
      open={createTarget === 'person'}
      onOpenChange={(next) => {
        if (!next) setCreateTarget(null);
      }}
      onCreated={(person) => {
        openObjectPanel({ type: 'person', id: person.id });
      }}
    />
    </>
  );
}
