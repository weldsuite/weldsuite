
import * as React from 'react';
import { useMemo, useState } from 'react';
import { useRouter, usePathname, Link } from '@/lib/router';
import {
  Inbox,
  Trash2,
  Star,
  Mail,
  SendHorizontal,
  File,
  Clock,
  Calendar,
  AlertCircle,
  TriangleAlert,
  ChevronDown,
  ChevronUp,
  Plus,
  Archive,
  Tag,
  MailX,
  Info,
  Check,
  X,
  PencilLine,
  MoreVertical,
  type LucideIcon,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import type { MenuGroupProps } from '@/components/app-sidebar-layout';
import { SidebarRowButton } from '@/components/layout/sidebar-row-highlight';
import { SidebarScopeSwitcher, type ScopeOption } from '@/components/layout/sidebar-scope-switcher';
import {
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@weldsuite/ui/components/sidebar';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Badge } from '@weldsuite/ui/components/badge';
import { Label } from '@weldsuite/ui/components/label';
import { Switch } from '@weldsuite/ui/components/switch';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { Slider } from '@weldsuite/ui/components/slider';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@weldsuite/ui/components/tooltip';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@weldsuite/ui/components/popover';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Mail as MailTypes } from '@/lib/api/types/apps/mail.types';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { mailKeys, useMailAccounts, useMailLabels } from '@/hooks/queries/use-mail-queries';
import { folderCountsFromStats } from '../lib/folder-counts';
import {
  useUserPreferences,
  useUpdateMailDefaultAccount,
} from '@/hooks/queries/use-settings-queries';
import { useAppApi } from '@/lib/api/use-app-api';
import type { MailLabelRow as MailLabel } from '@weldsuite/app-api-client/domains/mail-labels';
import { isSystemLabel } from '../lib/label-config';
import { mailAccountName } from '../lib/account-display';
import { mailAnalyticsGroup, resolveMailAccountId } from '../lib/sidebar-routes';
import { mailAccountScopeOption } from '../components/mail-account-avatar';
import { getLabelColor } from '@/components/shared/conversation-list';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import { isFeatureAvailable } from '@/lib/edition';
import { DEFAULT_LABEL_COLOR, LABEL_COLORS, type LabelColorValue } from '@/app/weldmail/lib/label-colors';

export function KeywordTagInput({
  id,
  value,
  onChange,
  placeholder,
}: Readonly<{
  id: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}>) {
  const { t } = useI18n();
  const [inputValue, setInputValue] = React.useState('');
  const inputRef = React.useRef<HTMLInputElement>(null);

  const tags = value
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

  // Stable content-based keys; an occurrence counter disambiguates repeated tags.
  const tagOccurrences = new Map<string, number>();
  const tagItems = tags.map((tag, index) => {
    const occurrence = tagOccurrences.get(tag) ?? 0;
    tagOccurrences.set(tag, occurrence + 1);
    return { tag, index, key: `${tag}-${occurrence}` };
  });

  // All at once: `tags` stays the same until the next render, so adding a pasted
  // list one by one would keep only its last word.
  const addTags = (added: string[]) => {
    const newTags = [...new Set([...tags, ...added.map((tag) => tag.trim()).filter(Boolean)])];
    if (newTags.length > tags.length) onChange(newTags.join(', '));
  };

  const commitInput = () => {
    addTags([inputValue]);
    setInputValue('');
  };

  const removeTag = (index: number) => {
    const newTags = tags.filter((_, i) => i !== index);
    onChange(newTags.join(', '));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === ',' || e.key === 'Enter') {
      e.preventDefault();
      commitInput();
    } else if (e.key === 'Backspace' && !inputValue && tags.length > 0) {
      removeTag(tags.length - 1);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    if (val.includes(',')) {
      const parts = val.split(',');
      addTags(parts.slice(0, -1));
      setInputValue(parts.at(-1) ?? '');
    } else {
      setInputValue(val);
    }
  };

  return (
    <div
      role="presentation"
      className="flex flex-wrap items-center gap-1.5 min-h-[36px] px-2.5 py-1.5 rounded-md border border-input bg-background cursor-text"
      onClick={() => inputRef.current?.focus()}
    >
      {tagItems.map(({ tag, index, key }) => (
        <Badge
          key={key}
          variant="secondary"
          className="text-xs px-2 py-0.5 gap-1 flex-shrink-0 rounded-sm"
        >
          {tag}
          <Button
            aria-label={t.mail.a11y.removeKeyword.replace('{keyword}', tag)}
            type="button"
            variant="ghost"
            size="icon"
            onClick={(e) => {
              e.stopPropagation();
              removeTag(index);
            }}
            className="ml-0.5 hover:text-foreground h-auto w-auto p-0"
          >
            <X className="size-[15px]" />
          </Button>
        </Badge>
      ))}
      <input
        id={id}
        ref={inputRef}
        value={inputValue}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onBlur={commitInput}
        placeholder={tags.length === 0 ? placeholder : ''}
        className="flex-1 min-w-[80px] bg-transparent outline-none text-sm placeholder:text-muted-foreground"
      />
    </div>
  );
}

/** The custom labels of a label list: system labels have their own mailbox rows. */
function sidebarLabelsFromRows(rows: MailLabel[]): MailTypes.Label[] {
  return rows
    .filter((l) => !isSystemLabel(l.name.toLowerCase()))
    .map((l) => ({
      id: l.id,
      name: l.name,
      color: l.color ?? undefined,
      count: l.messageCount || 0,
      aiEnabled: l.aiEnabled ?? undefined,
      aiKeywords: l.aiKeywords ?? undefined,
      aiDescription: l.aiDescription,
      aiConfidence: l.aiConfidence ?? undefined,
    }));
}

export function useMailSidebarItems(isActive: boolean): {
  menuGroups: MenuGroupProps[];
  dialogs: React.ReactNode;
} {
  const { t } = useI18n();
  const pathname = usePathname();
  const router = useRouter();

  const [showCreateLabelDialog, setShowCreateLabelDialog] = useState(false);
  const [newLabelName, setNewLabelName] = useState('');
  const [newLabelColor, setNewLabelColor] = useState<LabelColorValue>(DEFAULT_LABEL_COLOR);
  const [isCreatingLabel, setIsCreatingLabel] = useState(false);
  const [localLabels, setLocalLabels] = useState<MailTypes.Label[]>([]);
  // Edit label dialog state
  const [showEditLabelDialog, setShowEditLabelDialog] = useState(false);
  const [editingLabel, setEditingLabel] = useState<MailTypes.Label | null>(null);
  // The label whose deletion waits for confirmation.
  const [deletingLabel, setDeletingLabel] = useState<MailTypes.Label | null>(null);
  const [editLabelName, setEditLabelName] = useState('');
  const [editLabelColor, setEditLabelColor] = useState('');
  const [editAiEnabled, setEditAiEnabled] = useState(false);
  const [editAiKeywords, setEditAiKeywords] = useState('');
  const [editAiDescription, setEditAiDescription] = useState('');
  const [editAiConfidence, setEditAiConfidence] = useState(70);
  // The dialog opens on the name, selected, with the colour palette closed.
  const editNameInputRef = React.useRef<HTMLInputElement>(null);
  const [showEditPalette, setShowEditPalette] = useState(false);
  const [isUpdatingLabel, setIsUpdatingLabel] = useState(false);

  // Map label name (lowercase) → accountIds that own this label (for unified mode cross-account check)
  const labelAccountMap = useMemo<Record<string, string[]>>(() => ({}), []);
  // Null until the button is used: the list then opens by itself on a mailbox under it.
  const [showMoreChoice, setShowMoreChoice] = useState<boolean | null>(null);

  // Agent Auto-Labeling settings
  const [aiEnabled, setAiEnabled] = useState(false);
  const [aiKeywords, setAiKeywords] = useState('');
  const [aiDescription, setAiDescription] = useState('');
  const [aiConfidence, setAiConfidence] = useState(70);
  // Agent Auto-Draft settings

  // User-pinned default landing account (personal, server-backed per user).
  const { data: userPreferences } = useUserPreferences();
  const updateDefaultAccount = useUpdateMailDefaultAccount();
  const defaultEmailAccountId = userPreferences?.uiPreferences?.mailDefaultAccountId ?? null;

  const handleSetDefaultAccount = React.useCallback(
    (accountId: string | null) => {
      // Toggle off when the user re-selects the current default.
      const next = accountId && accountId !== defaultEmailAccountId ? accountId : null;
      updateDefaultAccount.mutate(next);
    },
    [defaultEmailAccountId, updateDefaultAccount],
  );

  // Detect unified mode
  const isUnified = pathname?.startsWith('/weldmail/unified') ?? false;

  // Email accounts: the shared React Query cache (`mailKeys.accounts()`)
  // instead of a second, uncached `mailAccounts.list()` fetch outside React
  // Query (weldsuite-documentation/plans/weldmail-mailbox-storage.md phase 1 item 9). `isActive`
  // keeps this from firing for every module's sidebar on every render — this
  // hook is called unconditionally for all of them (see `unified-module-sidebar.tsx`).
  const accountsQuery = useMailAccounts(isActive);
  const localEmailAccounts = React.useMemo(() => accountsQuery.data?.data ?? [], [accountsQuery.data]);
  const accountsLoading = isActive && accountsQuery.isLoading;

  // For static routes like /weldmail/inbox, resolve the default/first account
  const resolvedAccountId = resolveMailAccountId(pathname, isUnified, localEmailAccounts);

  const { mailLabels, mailMessages } = useAppApi();
  const queryClient = useQueryClient();

  // The legacy `mailApi.*` facade announces an account write with a window
  // event instead of invalidating queries.
  React.useEffect(() => {
    const handler = () => void queryClient.invalidateQueries({ queryKey: mailKeys.accounts() });
    window.addEventListener('mail-accounts-changed', handler);
    return () => window.removeEventListener('mail-accounts-changed', handler);
  }, [queryClient]);

  // The labels under "Labels" are a query, so creating, renaming or deleting one
  // anywhere (the Labels settings page included) refreshes the sidebar through
  // the `['mail', 'labels']` invalidation. They used to be fetched once per
  // account and then only edited in local state, which left them stale.
  // Unified mode: no accountId → server aggregates across all accounts
  // Per-account: pass accountId → scoped to that account
  //
  // The key carries the account, so a response only ever shows for the request
  // that is current: opening /weldmail asks for the default account and then,
  // after the redirect, for the unified list; a late answer for the first can
  // no longer replace the second.
  const labelsAccountId = isUnified ? undefined : resolvedAccountId;
  const labelsQuery = useMailLabels(labelsAccountId, isActive && (isUnified || !!resolvedAccountId));
  const labelRows = labelsQuery.data?.data;
  React.useEffect(() => {
    setLocalLabels(sidebarLabelsFromRows(labelRows ?? []));
  }, [labelRows]);

  // Folder badge counts: one stats query per mailbox in view. They live under
  // the `['mail']` key, so every mail mutation and every realtime mail event
  // (new mail, read, move) refreshes them. They used to be fetched once on
  // mount, which left the badges stale until a reload.
  const statsAccountIds = React.useMemo(() => {
    if (!isActive) return [];
    if (isUnified) return localEmailAccounts.map((acc) => acc.id);
    return resolvedAccountId ? [resolvedAccountId] : [];
  }, [isActive, isUnified, localEmailAccounts, resolvedAccountId]);

  const statsQueries = useQueries({
    queries: statsAccountIds.map((id) => ({
      queryKey: mailKeys.messageStats(id),
      queryFn: () => mailMessages.stats(id),
    })),
  });
  const statsVersion = statsQueries.map((q) => q.dataUpdatedAt).join(',');
  const folderCounts = React.useMemo(
    () => folderCountsFromStats(statsQueries.map((q) => q.data?.data)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- statsQueries is a new array every render; statsVersion changes when its data does
    [statsVersion],
  );

  // The legacy `mailApi.*` facade announces its writes with a window event
  // instead of invalidating queries.
  React.useEffect(() => {
    const handler = () => {
      void queryClient.invalidateQueries({ queryKey: [...mailKeys.all, 'messages', 'stats'] });
    };
    window.addEventListener('mail-messages-changed', handler);
    return () => window.removeEventListener('mail-messages-changed', handler);
  }, [queryClient]);

  const handleCreateLabel = async () => {
    const name = newLabelName.trim();
    if (!name) {
      toast.error(t.mail.sidebar.labelNameEmpty);
      return;
    }
    if (localLabels.some((l) => l.name.toLowerCase() === name.toLowerCase())) {
      toast.error(t.mail.sidebar.labelNameExists);
      return;
    }
    if (!resolvedAccountId) {
      toast.error(t.mail.sidebar.noEmailAccountSelected);
      return;
    }

    setIsCreatingLabel(true);
    const keywordsArray =
      aiEnabled && aiKeywords.trim()
        ? aiKeywords
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean)
        : undefined;

    try {
      const result = await mailLabels.create({
        accountId: resolvedAccountId!,
        name,
        color: newLabelColor,
        aiEnabled: aiEnabled || undefined,
        aiKeywords: keywordsArray,
        aiDescription: aiEnabled && aiDescription.trim() ? aiDescription.trim() : undefined,
        aiConfidence: aiEnabled ? aiConfidence : undefined,
      });

      const created = result.data;
      const newLabel: MailTypes.Label = {
        id: created.id,
        name: created.name,
        color: created.color ?? undefined,
        count: created.messageCount || 0,
        aiEnabled: created.aiEnabled ?? undefined,
        aiKeywords: created.aiKeywords ?? undefined,
        aiDescription: created.aiDescription,
        aiConfidence: created.aiConfidence ?? undefined,
      };
      setLocalLabels((prev) => [...prev, newLabel]);
      void queryClient.invalidateQueries({ queryKey: mailKeys.labelsAll() });
      toast.success(t.mail.sidebar.labelCreated);
      closeCreateLabelDialog();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.mail.sidebar.failedToCreateLabel);
    }
    setIsCreatingLabel(false);
  };

  // The form is cleared when the dialog opens, not when it closes: clearing it
  // on close switched Agent Auto-Labeling off and collapsed its fields while the
  // dialog was still fading out.
  const openCreateLabelDialog = () => {
    setNewLabelName('');
    setNewLabelColor(DEFAULT_LABEL_COLOR);
    setAiEnabled(false);
    setAiKeywords('');
    setAiDescription('');
    setAiConfidence(70);
    setShowCreateLabelDialog(true);
  };

  const closeCreateLabelDialog = () => setShowCreateLabelDialog(false);

  const handleOpenEditLabel = (label: MailTypes.Label) => {
    setEditingLabel(label);
    setEditLabelName(label.name);
    setEditLabelColor(label.color || DEFAULT_LABEL_COLOR);
    setEditAiEnabled(label.aiEnabled || false);
    setEditAiKeywords(label.aiKeywords?.join(', ') || '');
    setEditAiDescription(label.aiDescription || '');
    setEditAiConfidence(label.aiConfidence ?? 70);
    setShowEditPalette(false);
    setShowEditLabelDialog(true);
  };

  // Opening fills every field from the label, so closing leaves them alone and
  // the dialog fades out exactly as it looked.
  const closeEditLabelDialog = () => {
    setShowEditPalette(false);
    setShowEditLabelDialog(false);
  };

  const getMailUrl = (path: string) => {
    if (isUnified) return `/weldmail/unified${path}`;
    if (!resolvedAccountId) return '#';
    return `/weldmail/${resolvedAccountId}${path}`;
  };
  const labelPath = (label: MailTypes.Label) => getMailUrl(`/${encodeURIComponent(label.name.toLowerCase())}`);

  const handleUpdateLabel = async () => {
    if (!editingLabel?.id) return;
    const name = editLabelName.trim();
    if (!name) {
      toast.error(t.mail.sidebar.labelNameEmpty);
      return;
    }
    if (localLabels.some((l) => l.id !== editingLabel.id && l.name.toLowerCase() === name.toLowerCase())) {
      toast.error(t.mail.sidebar.labelNameExists);
      return;
    }

    setIsUpdatingLabel(true);
    // Everything goes along, off and empty included: a field left out keeps its old value.
    const aiKeywords = editAiKeywords.split(',').map((k) => k.trim()).filter(Boolean);

    try {
      const result = await mailLabels.update(editingLabel.id, {
        name,
        color: editLabelColor,
        aiEnabled: editAiEnabled,
        aiKeywords,
        aiDescription: editAiDescription.trim(),
        aiConfidence: editAiConfidence,
      });

      const updated = result.data;
      setLocalLabels((prev) =>
        prev.map((l) =>
          l.id === editingLabel.id
            ? {
                ...l,
                name: updated.name,
                color: updated.color ?? undefined,
                count: updated.messageCount || 0,
                aiEnabled: updated.aiEnabled ?? undefined,
                aiKeywords: updated.aiKeywords ?? undefined,
                aiDescription: updated.aiDescription,
                aiConfidence: updated.aiConfidence ?? undefined,
              }
            : l
        )
      );
      void queryClient.invalidateQueries({ queryKey: mailKeys.labelsAll() });
      toast.success(t.mail.sidebar.labelUpdated);
      closeEditLabelDialog();
      // The address holds the name: follow the label when it (or a mail in it) is open.
      const oldPath = labelPath(editingLabel);
      const newPath = labelPath({ ...editingLabel, name: updated.name });
      if (oldPath !== newPath && (pathname === oldPath || pathname?.startsWith(`${oldPath}/`))) {
        router.replace(newPath + pathname.slice(oldPath.length));
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.mail.sidebar.failedToUpdateLabel);
    }
    setIsUpdatingLabel(false);
  };

  // Handle account switching
  const handleAccountSwitch = (newAccountId: string) => {
    if (newAccountId === 'unified') {
      router.push('/weldmail/unified/inbox');
    } else {
      router.push(`/weldmail/${newAccountId}/inbox`);
    }
  };

  const handleAccountAdd = () => {
    router.push('/settings/apps/weldmail');
  };

  // Default empty result for non-active
  const emptyResult = {
    menuGroups: [],
    dialogs: null,
  };

  if (!isActive) {
    return emptyResult;
  }

  const hasEmailAccounts = localEmailAccounts.length > 0;
  const currentAccount = localEmailAccounts.find((acc) => acc.id === resolvedAccountId);


  // The mails keep everything else; only the label goes. Its own view closes.
  const handleDeleteLabel = async () => {
    const label = deletingLabel;
    if (!label?.id) return;
    try {
      await mailLabels.delete(label.id);
      setLocalLabels((prev) => prev.filter((l) => l.id !== label.id));
      void queryClient.invalidateQueries({ queryKey: mailKeys.labelsAll() });
      toast.success(t.mail.settingsLabels.labelDeletedSuccessfully);
      setDeletingLabel(null);
      if (pathname === labelPath(label)) router.push(getMailUrl('/inbox'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.mail.settingsLabels.failedToDeleteLabel);
    }
  };

  const importantMailboxItems: Array<{
    title: string;
    href: string;
    icon: LucideIcon;
    count: number;
    iconClassName?: string;
  }> = [
    { title: t.mail.sidebar.inbox, href: getMailUrl('/inbox'), icon: Inbox, count: folderCounts['inbox'] || 0 },
    { title: t.mail.sidebar.promotions, href: getMailUrl('/promotions'), icon: Tag, count: folderCounts['promotions'] || 0 },
    { title: t.mail.sidebar.starred, href: getMailUrl('/starred'), icon: Star, count: folderCounts['starred'] || 0 },
    { title: t.mail.sidebar.sent, href: getMailUrl('/sent'), icon: SendHorizontal, iconClassName: 'opacity-80', count: folderCounts['sent'] || 0 },
    { title: t.mail.sidebar.drafts, href: getMailUrl('/drafts'), icon: File, count: folderCounts['drafts'] || 0 },
  ];

  const lessMailboxItems = [
    { title: t.mail.sidebar.scheduled, href: getMailUrl('/scheduled'), icon: Calendar, count: folderCounts['scheduled'] || 0 },
    { title: t.mail.sidebar.snoozed, href: getMailUrl('/snoozed'), icon: Clock, count: folderCounts['snoozed'] || 0 },
    { title: t.mail.sidebar.important, href: getMailUrl('/important'), icon: AlertCircle, count: folderCounts['important'] || 0 },
    { title: t.mail.sidebar.allMail, href: getMailUrl('/all'), icon: Mail, count: folderCounts['all'] || 0 },
    { title: t.mail.sidebar.archive, href: getMailUrl('/archive'), icon: Archive, count: folderCounts['archive'] || 0 },
    { title: t.mail.sidebar.spam, href: getMailUrl('/spam'), icon: TriangleAlert, count: folderCounts['spam'] || 0 },
    { title: t.mail.sidebar.trash, href: getMailUrl('/trash'), icon: Trash2, count: folderCounts['trash'] || 0 },
    { title: t.mail.sidebar.subscriptions, href: '/weldmail/subscriptions', icon: MailX, count: 0 },
  ];


  const getDragAccountIds = (labelKey: string): string[] => {
    if (isUnified) return labelAccountMap[labelKey] || [];
    return resolvedAccountId ? [resolvedAccountId] : [];
  };

  const isOpenItem = (item: { href: string }) =>
    pathname === item.href || (pathname?.startsWith(item.href + '/') ?? false);

  const showMore = showMoreChoice ?? lessMailboxItems.some(isOpenItem);
  const MoreToggleIcon = showMore ? ChevronUp : ChevronDown;
  const moreToggleLabel = showMore ? t.mail.sidebar.less : t.mail.sidebar.more;

  const renderMailboxBody = () => {
    if (accountsLoading) {
      return (
        <div className="px-3 py-1.5 space-y-1">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="flex items-center gap-2 px-2 py-1.5">
              <Skeleton className="h-4 w-4 rounded" />
              <Skeleton className="h-4 flex-1" />
            </div>
          ))}
        </div>
      );
    }
    if (accountsQuery.isError && !accountsQuery.data) {
      return (
        <div role="alert" className="px-3 py-4 space-y-3">
          <p className="text-sm text-muted-foreground">{t.mail.shared.failedToLoadMail}</p>
          <Button variant="outline" size="sm" onClick={() => void accountsQuery.refetch()}>
            {t.common.actions.retry}
          </Button>
        </div>
      );
    }
    if (!hasEmailAccounts) {
      return (
        <div className="px-3 py-4 space-y-3">
          <p className="text-sm text-muted-foreground">{t.mail.sidebar.noEmailAccountConnected}</p>
        </div>
      );
    }
    return (
      <SidebarMenu key={resolvedAccountId || 'no-account'}>
        {importantMailboxItems.map((item) => {
          const Icon = item.icon;
          const isActive = isOpenItem(item);
          return (
            <SidebarMenuItem key={item.title}>
              <SidebarRowButton asChild row={item.href} isActive={isActive}>
                <Link href={item.href}>
                  <Icon className={`h-4 w-4 ${item.iconClassName || ''}`} />
                  <span>{item.title}</span>
                </Link>
              </SidebarRowButton>
              {item.count > 0 && <SidebarMenuBadge>{item.count}</SidebarMenuBadge>}
            </SidebarMenuItem>
          );
        })}
        {lessMailboxItems.map((item) => {
            const Icon = item.icon;
            const isItemActive = isOpenItem(item);
            // Closed, "More" still shows the one that is open, so the menu says where you are.
            if (!showMore && !isItemActive) return null;
            return (
              <SidebarMenuItem key={item.title}>
                <SidebarRowButton asChild row={item.href} isActive={isItemActive}>
                  <Link href={item.href}>
                    <Icon className="h-4 w-4" />
                    <span>{item.title}</span>
                  </Link>
                </SidebarRowButton>
                {item.count > 0 && <SidebarMenuBadge>{item.count}</SidebarMenuBadge>}
              </SidebarMenuItem>
            );
          })}
        <SidebarMenuItem>
          <SidebarMenuButton onClick={() => setShowMoreChoice(!showMore)} className="hover:bg-sidebar-accent/60">
            <MoreToggleIcon className="h-4 w-4" />
            <span>{moreToggleLabel}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    );
  };

  const mailboxGroup: MenuGroupProps = {
    group: t.mail.sidebar.mailboxes,
    customContent: (
      <div key={`mailbox-content-${resolvedAccountId || 'none'}`} suppressHydrationWarning>
        {renderMailboxBody()}
      </div>
    ),
    items: [],
  };

  const labelsGroup: MenuGroupProps = {
    group: t.mail.sidebar.labels,
    onAdd: openCreateLabelDialog,
    customContent: (
      <div key={`labels-content-${resolvedAccountId || 'none'}`}>
        <SidebarMenu>
          {localLabels.map((label) => {
            const labelHref = labelPath(label);
            const isLabelActive = pathname === labelHref;
            const color = getLabelColor(label.name, label.color ? { [label.name]: label.color } : undefined);
            const labelKey = label.name.toLowerCase();
            // In unified mode, pass accountIds that own this label; in single-account mode, pass the current account
            const dragAccountIds = getDragAccountIds(labelKey);
            return (
              <SidebarMenuItem key={label.name} className="group/label relative">
                {/* The 3-dots lives in an absolutely-positioned sibling, so
                    hovering it moves the cursor off this link. Drive the row
                    highlight off the row group instead so it stays lit while the
                    button (and its own hover patch) is being used. */}
                <SidebarRowButton
                  asChild
                  row={labelHref}
                  isActive={isLabelActive}
                  className="group-hover/label:bg-sidebar-accent/60 group-hover/label:text-sidebar-accent-foreground group-hover/label:pr-7 group-focus-within/label:pr-7 group-has-[[data-state=open]]/label:bg-sidebar-accent/60 group-has-[[data-state=open]]/label:text-sidebar-accent-foreground group-has-[[data-state=open]]/label:pr-7"
                >
                  <Link
                    href={labelHref}
                    draggable
                    onDragStart={(e) => {
                      const data = JSON.stringify({ name: label.name, accountIds: dragAccountIds });
                      e.dataTransfer.setData('application/x-mail-label', data);
                      e.dataTransfer.effectAllowed = 'copy';
                      const badge = document.createElement('span');
                      badge.textContent = label.name;
                      badge.style.cssText = `padding:4px 10px;border-radius:6px;font-size:12px;font-weight:500;background:${color};color:#fff;position:fixed;top:-100px;`;
                      document.body.appendChild(badge);
                      e.dataTransfer.setDragImage(badge, badge.offsetWidth / 2, badge.offsetHeight / 2);
                      requestAnimationFrame(() => badge.remove());
                    }}
                  >
                    {/* A row like the mailboxes': the colour dot sits where their icon does. */}
                    <span className="flex h-4 w-4 shrink-0 items-center justify-center" aria-hidden="true">
                      <span className="size-2.5 rounded-full" style={{ backgroundColor: color }} />
                    </span>
                    <span className="truncate">{label.name}</span>
                    {label.count > 0 && (
                      <span className="ml-auto px-1 text-xs font-medium tabular-nums text-sidebar-foreground group-hover/label:hidden group-focus-within/label:hidden group-has-[[data-state=open]]/label:hidden">{label.count}</span>
                    )}
                  </Link>
                </SidebarRowButton>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button aria-label={t.mail.a11y.labelOptions}
                      variant="ghost"
                      size="icon"
                      className="absolute right-1 top-1/2 -translate-y-1/2 h-6 w-6 hover:bg-black/[0.05] dark:hover:bg-black/20 data-[state=open]:bg-black/[0.05] dark:data-[state=open]:bg-black/20 rounded-md hidden group-hover/label:flex group-focus-within/label:flex data-[state=open]:flex"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <MoreVertical className="h-3.5 w-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-36">
                    <DropdownMenuItem onClick={() => handleOpenEditLabel(label)}>
                      <PencilLine className="h-3.5 w-3.5 mr-0.5" />
                      {t.mail.sidebar.edit}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() => setDeletingLabel(label)}
                    >
                      <Trash2 className="h-3.5 w-3.5 mr-0.5" />
                      {t.mail.sidebar.delete}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </SidebarMenuItem>
            );
          })}
          {localLabels.length === 0 && (
            <div className="px-2 py-2">
              <Button
                variant="ghost"
                onClick={openCreateLabelDialog}
                className="w-full h-9 border border-dashed border-muted-foreground/25 rounded-md text-xs text-muted-foreground hover:border-muted-foreground/40 hover:text-foreground transition-colors flex items-center justify-center gap-1.5"
              >
                <Plus className="h-3.5 w-3.5" />
                {t.mail.sidebar.addLabel}
              </Button>
            </div>
          )}
        </SidebarMenu>
      </div>
    ),
    items: [],
  };

  // Account switcher on top of the sidebar — "All Accounts" when 2+ accounts exist.
  const accountOptions: ScopeOption[] = [
    ...(localEmailAccounts.length >= 2
      ? [
          {
            id: 'unified',
            name: t.mail.sidebar.allAccounts,
            description: t.mail.sidebar.accountCount.replace('{count}', String(localEmailAccounts.length)),
            stack: localEmailAccounts.map(mailAccountName),
          },
        ]
      : []),
    ...localEmailAccounts.map((acc) => {
      const isDefault = defaultEmailAccountId === acc.id;
      const defaultToggleLabel = isDefault ? t.mail.sidebar.defaultAccount : t.mail.sidebar.setAsDefault;
      return {
        ...mailAccountScopeOption(acc),
        trailing: (
          <button
            type="button"
            title={defaultToggleLabel}
            aria-label={defaultToggleLabel}
            aria-pressed={isDefault}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              handleSetDefaultAccount(acc.id);
            }}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-sm hover:bg-accent-foreground/10"
          >
            <Star
              className={cn(
                'h-3.5 w-3.5',
                isDefault ? 'fill-yellow-400 text-yellow-400' : 'text-muted-foreground',
              )}
            />
          </button>
        ),
      };
    }),
  ];

  const accountSwitcherGroup: MenuGroupProps = {
    group: '',
    items: [],
    customContent: (
      <SidebarScopeSwitcher
        options={accountOptions}
        currentId={isUnified ? 'unified' : currentAccount?.id}
        onSelect={handleAccountSwitch}
        placeholder={t.mail.sidebar.emailAccounts}
        addLabel={t.mail.sidebar.addAccount}
        onAdd={handleAccountAdd}
      />
    ),
  };

  const menuGroups: MenuGroupProps[] = [
    ...(hasEmailAccounts ? [accountSwitcherGroup] : []),
    mailboxGroup,
    ...(hasEmailAccounts ? [mailAnalyticsGroup(t.mail.sidebar.analytics), labelsGroup] : []),
  ];

  const dialogs = (
    <>
    {/* Edit Label Dialog */}
    <Dialog open={showEditLabelDialog} onOpenChange={(open) => { if (!open) closeEditLabelDialog(); }}>
      <DialogContent aria-describedby={undefined}
        onOpenAutoFocus={(e) => {
          // Radix would focus the first control (the colour button).
          e.preventDefault();
          editNameInputRef.current?.focus();
          editNameInputRef.current?.select();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t.mail.sidebar.editLabel}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="sidebar-edit-label-name">{t.mail.sidebar.labelName}</Label>
            <div className="flex items-center gap-2">
              <Popover open={showEditPalette} onOpenChange={setShowEditPalette}>
                <PopoverTrigger asChild>
                  <Button aria-label={t.mail.a11y.labelColor}
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="rounded-md border border-input flex-shrink-0 hover:bg-accent transition-colors"
                  >
                    <div className="w-5 h-5 rounded" style={{ backgroundColor: editLabelColor }} />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-2" align="start">
                  <div className="grid grid-cols-8 gap-1.5">
                    {LABEL_COLORS.map((color) => (
                      <Button
                        key={color.value}
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => setEditLabelColor(color.value)}
                        className="w-7 h-7 rounded-md flex items-center justify-center hover:scale-110 transition-transform"
                        style={{ backgroundColor: color.value }}
                        title={t.mail.sidebar[color.key]}
                      >
                        {editLabelColor === color.value && (
                          <Check className="h-3.5 w-3.5 text-white drop-shadow-sm" strokeWidth={3} />
                        )}
                      </Button>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>
              <Input
                id="sidebar-edit-label-name"
                ref={editNameInputRef}
                placeholder={t.mail.sidebar.enterLabelName}
                value={editLabelName}
                onChange={(e) => setEditLabelName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isUpdatingLabel) void handleUpdateLabel();
                }}
              />
            </div>
          </div>

          {/* AI auto-labeling runs on WeldMail's AI (`mail-ai`). */}
          <div className="pt-4 mt-2" hidden={!isFeatureAvailable('mail-ai')}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Label className="flex items-center gap-2">
                  <img src="/assets/images/weldagent/logo-light.png" alt="AI" width={18} height={18} />
                  {t.mail.sidebar.agentAutoLabeling}
                </Label>
              </div>
              <Switch checked={editAiEnabled} onCheckedChange={setEditAiEnabled} aria-label={t.mail.sidebar.agentAutoLabeling} />
            </div>

            <div className={`grid transition-all duration-300 ease-in-out ${editAiEnabled ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}>
              <div className="overflow-hidden">
                <div className="space-y-4 pt-4 pb-2">
                  <div className="space-y-2">
                    <Label htmlFor="sidebar-edit-ai-keywords">{t.mail.sidebar.labelKeywords}</Label>
                    <KeywordTagInput
                      id="sidebar-edit-ai-keywords"
                      value={editAiKeywords}
                      onChange={setEditAiKeywords}
                      placeholder={t.mail.sidebar.typeAndPressComma}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="sidebar-edit-ai-description">{t.mail.sidebar.labelAiDescription}</Label>
                    <Textarea
                      id="sidebar-edit-ai-description"
                      placeholder={t.mail.sidebar.applyToEmailsAbout}
                      value={editAiDescription}
                      onChange={(e) => setEditAiDescription(e.target.value)}
                      rows={3}
                      className="bg-background"
                    />
                  </div>
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <Label>{t.mail.sidebar.labelMinConfidence}</Label>
                      <span className="text-sm font-medium tabular-nums">{editAiConfidence}%</span>
                    </div>
                    <Slider
                      value={[editAiConfidence]}
                      onValueChange={(value) => setEditAiConfidence(value[0])}
                      min={0}
                      max={100}
                      step={5}
                      className="w-full"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={closeEditLabelDialog} disabled={isUpdatingLabel}>
            {t.mail.sidebar.cancel}
          </Button>
          <Button onClick={handleUpdateLabel} disabled={isUpdatingLabel}>
            {isUpdatingLabel ? t.mail.sidebar.saving : t.mail.sidebar.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    {/* Create Label Dialog */}
    <Dialog open={showCreateLabelDialog} onOpenChange={(open) => { if (!open) closeCreateLabelDialog(); }}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t.mail.sidebar.createLabel}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="sidebar-label-name">{t.mail.sidebar.labelName}</Label>
            <div className="flex items-center gap-2">
              <Popover>
                <PopoverTrigger asChild>
                  <Button aria-label={t.mail.a11y.labelColor}
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="rounded-md border border-input flex-shrink-0 hover:bg-accent transition-colors"
                  >
                    <div
                      className="w-5 h-5 rounded"
                      style={{ backgroundColor: newLabelColor }}
                    />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-2" align="start">
                  <div className="grid grid-cols-8 gap-1.5">
                    {LABEL_COLORS.map((color) => (
                      <Button
                        key={color.value}
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => setNewLabelColor(color.value)}
                        className="w-7 h-7 rounded-md flex items-center justify-center hover:scale-110 transition-transform"
                        style={{ backgroundColor: color.value }}
                        title={t.mail.sidebar[color.key]}
                      >
                        {newLabelColor === color.value && (
                          <Check className="h-3.5 w-3.5 text-white drop-shadow-sm" strokeWidth={3} />
                        )}
                      </Button>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>
              <Input
                id="sidebar-label-name"
                placeholder={t.mail.sidebar.enterLabelName}
                value={newLabelName}
                onChange={(e) => setNewLabelName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isCreatingLabel) {
                    void handleCreateLabel();
                  }
                }}
                autoFocus
              />
            </div>
          </div>

          {/* Agent Auto-Labeling Configuration: runs on WeldMail's AI (`mail-ai`). */}
          <div className="pt-4 mt-2" hidden={!isFeatureAvailable('mail-ai')}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Label className="flex items-center gap-2">
                  <img src="/assets/images/weldagent/logo-light.png" alt="AI" width={18} height={18} />
                  {t.mail.sidebar.agentAutoLabeling}
                </Label>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button aria-label={t.mail.a11y.moreInfo} type="button" variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground h-auto w-auto p-0">
                      <Info className="h-3.5 w-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top" className="max-w-[220px]">
                    {t.mail.sidebar.tooltipAutoLabel}
                  </TooltipContent>
                </Tooltip>
              </div>
              <Switch checked={aiEnabled} onCheckedChange={setAiEnabled} aria-label={t.mail.sidebar.agentAutoLabeling} />
            </div>

            <div className={`grid transition-all duration-300 ease-in-out ${aiEnabled ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}>
              <div className="overflow-hidden">
                <div className="space-y-4 pt-4 pb-2">
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5">
                      <Label htmlFor="sidebar-ai-keywords">{t.mail.sidebar.labelKeywords}</Label>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button aria-label={t.mail.a11y.moreInfo} type="button" variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground h-auto w-auto p-0">
                            <Info className="h-3.5 w-3.5" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent side="top" className="max-w-[220px]">
                          {t.mail.sidebar.tooltipKeywords}
                        </TooltipContent>
                      </Tooltip>
                    </div>
                    <KeywordTagInput
                      id="sidebar-ai-keywords"
                      value={aiKeywords}
                      onChange={setAiKeywords}
                      placeholder={t.mail.sidebar.typeAndPressComma}
                    />
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5">
                      <Label htmlFor="sidebar-ai-description">{t.mail.sidebar.labelAiDescription}</Label>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button aria-label={t.mail.a11y.moreInfo} type="button" variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground h-auto w-auto p-0">
                            <Info className="h-3.5 w-3.5" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent side="top" className="max-w-[220px]">
                          {t.mail.sidebar.tooltipAiDescription}
                        </TooltipContent>
                      </Tooltip>
                    </div>
                    <Textarea
                      id="sidebar-ai-description"
                      placeholder={t.mail.sidebar.applyToEmailsAboutPlaceholder}
                      value={aiDescription}
                      onChange={(e) => setAiDescription(e.target.value)}
                      rows={3}
                      className="bg-background"
                    />
                  </div>
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <Label>{t.mail.sidebar.labelMinConfidence}</Label>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button aria-label={t.mail.a11y.moreInfo} type="button" variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground h-auto w-auto p-0">
                              <Info className="h-3.5 w-3.5" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent side="top" className="max-w-[220px]">
                            {t.mail.sidebar.tooltipMinConfidence}
                          </TooltipContent>
                        </Tooltip>
                      </div>
                      <span className="text-sm font-medium tabular-nums">{aiConfidence}%</span>
                    </div>
                    <Slider
                      value={[aiConfidence]}
                      onValueChange={(value) => setAiConfidence(value[0])}
                      min={0}
                      max={100}
                      step={5}
                      className="w-full"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

        </div>
        <DialogFooter>
          <Button variant="outline" onClick={closeCreateLabelDialog} disabled={isCreatingLabel}>
            {t.mail.sidebar.cancel}
          </Button>
          <Button onClick={handleCreateLabel} disabled={isCreatingLabel}>
            {isCreatingLabel ? t.mail.sidebar.creating : t.mail.sidebar.create}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <ConfirmDialog
      open={deletingLabel !== null}
      onOpenChange={(open) => {
        if (!open) setDeletingLabel(null);
      }}
      title={t.mail.settingsLabels.confirmDeleteTitle}
      description={t.mail.settingsLabels.confirmDeleteDescription.replace('{name}', deletingLabel?.name ?? '')}
      confirmLabel={t.mail.settingsLabels.delete}
      cancelLabel={t.mail.sidebar.cancel}
      variant="destructive"
      onConfirm={handleDeleteLabel}
    />
    </>
  );

  return {
    menuGroups,
    dialogs,
  };
}
