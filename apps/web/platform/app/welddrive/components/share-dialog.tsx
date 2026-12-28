import { ChevronLeft, Download, Globe, Link2, Loader2, Users, X } from 'lucide-react';
import { useId, useMemo, useState, type ReactNode } from 'react';
import { useUser } from '@/lib/auth';
import { toast } from 'sonner';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Button } from '@weldsuite/ui/components/button';
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxValue,
  useComboboxAnchor,
} from '@weldsuite/ui/components/combobox';
import { CopyButton } from '@weldsuite/ui/components/copy-button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { Field, FieldDescription, FieldLabel, FieldLegend, FieldSet, FieldTitle } from '@weldsuite/ui/components/field';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { Textarea } from '@weldsuite/ui/components/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import type {
  DriveGeneralAccess,
  DriveItemSharing,
  DriveSharePerson,
  DriveShareRole,
} from '@weldsuite/core-api-client/schemas/drive-shares';
import { DRIVE_GENERAL_ACCESS, DRIVE_SHARE_MESSAGE_MAX } from '@weldsuite/core-api-client/schemas/drive-shares';
import type { DriveFolder, UnifiedFile } from '@/lib/api/domains/welddrive';
import { useI18n } from '@/lib/i18n/provider';
import { publicLink } from '@/lib/workspace-url-rewrite';
import { useWorkspaceMemberDirectory, type WorkspaceMember } from '@/hooks/queries/use-settings-queries';
import {
  useDriveItemSharing,
  useDrivePublicLink,
  useSetDriveGeneralAccess,
  useShareDriveItem,
  useUnshareDriveItem,
  type DriveItemRef,
} from '@/hooks/queries/use-drive-queries';
import {
  DriveAccessList,
  PersonAvatar,
  personLabel,
} from './drive-access-list';
import { driveItemLink, isDriveUpload } from './drive-utils';
import { PublicLinkSection } from './public-link-section';

/** What the Share dialog is open for. */
export type DriveShareTarget =
  | { kind: 'file'; file: UnifiedFile }
  | { kind: 'folder'; folder: DriveFolder }
  /**
   * A drive file shared from the module that opens it (a WeldDocs document): its id, name and in-app link.
   * `recordFile`: the module keeps it for one of its records (a WeldFlow project sheet), whose access it follows.
   */
  | { kind: 'item'; fileId: string; name: string; link: string; recordFile?: boolean; description?: string };

/** One of a module's download choices, listed under "Download as" in the dialog's Export view. */
export interface ShareDownload {
  label: string;
  /** The file type's icon, before the label. */
  icon: ReactNode;
  onSelect: () => void;
}

interface ShareDialogProps {
  target: DriveShareTarget | null;
  onOpenChange: (open: boolean) => void;
  downloads?: ShareDownload[];
}

/** The dialog's views: the people and access, adding people, the public link, the export choices. */
type View = 'main' | 'invite' | 'publicLink' | 'export';

/** What is being shared, by name. */
function targetName(target: DriveShareTarget | null): string {
  if (!target) return '';
  if (target.kind === 'file') return target.file.name;
  return target.kind === 'folder' ? target.folder.name : target.name;
}

/** Read out under the title: the module's own wording for what it shares, else the drive's for a file or folder. */
function targetDescription(
  target: DriveShareTarget | null,
  share: { descriptionFile: string; descriptionFolder: string },
): string {
  if (target?.kind === 'item' && target.description) return target.description;
  return target?.kind === 'folder' ? share.descriptionFolder : share.descriptionFile;
}

function targetLink(target: DriveShareTarget | null): string | null {
  if (!target) return null;
  if (target.kind === 'item') return target.link;
  if (target.kind === 'file') return driveItemLink(target.file);
  return publicLink(`/welddrive?folderId=${encodeURIComponent(target.folder.id)}`);
}

/** Drive's own items have sharing; a file a module keeps for a record follows that module. */
function sharingItem(target: DriveShareTarget | null): DriveItemRef | null {
  if (!target) return null;
  if (target.kind === 'folder') return { kind: 'folder', id: target.folder.id };
  if (target.kind === 'item') return target.recordFile ? null : { kind: 'file', id: target.fileId };
  return isDriveUpload(target.file) ? { kind: 'file', id: target.file.id } : null;
}

const memberPerson = (member: WorkspaceMember): DriveSharePerson => ({
  userId: member.userId,
  name: member.name ?? null,
  email: member.email ?? null,
  picture: member.picture ?? null,
});

const memberLabel = (member: WorkspaceMember) => personLabel(memberPerson(member));

/** Workspace members who can be added: active, and not already on the list. */
function useShareCandidates(sharing: DriveItemSharing | undefined): WorkspaceMember[] {
  const { user } = useUser();
  const { data } = useWorkspaceMemberDirectory();
  return useMemo(() => {
    const present = new Set<string>([
      ...(sharing?.owner ? [sharing.owner.userId] : []),
      ...(sharing?.shares.map((s) => s.userId) ?? []),
      ...(user?.id ? [user.id] : []),
    ]);
    return (data?.data ?? []).filter(
      (m) => !present.has(m.userId) && (!m.status || m.status.toUpperCase() === 'ACTIVE'),
    );
  }, [data, sharing, user?.id]);
}

/**
 * The row at the top of each view: back (on a view under the first), the
 * title, and close. Both buttons are 28px around a 16px icon.
 */
function ViewHeader({ title, onBack }: Readonly<{ title: string; onBack?: () => void }>) {
  const { t } = useI18n();
  return (
    <DialogHeader className="flex-row items-center gap-2 text-left">
      {onBack && (
        <Button variant="ghost" size="icon-sm" className="size-7" aria-label={t.common.actions.back} onClick={onBack}>
          <ChevronLeft />
        </Button>
      )}
      <DialogTitle className="min-w-0 flex-1 truncate" title={title}>
        {title}
      </DialogTitle>
      <DialogClose asChild>
        <Button variant="ghost" size="icon-sm" className="size-7" aria-label={t.common.actions.close}>
          <X />
        </Button>
      </DialogClose>
    </DialogHeader>
  );
}

function CopyLink({ link }: Readonly<{ link: string }>) {
  const { t } = useI18n();
  return (
    <CopyButton
      value={link}
      label={t.welddrive.share.copyLink}
      showLabel
      size="default"
      icon={Link2}
      copiedLabel={t.welddrive.publicLink.copied}
      failedLabel={t.welddrive.publicLink.copyFailed}
    />
  );
}

/** Teammates as chips, picked from a list that opens as you type (shadcn's chips combobox). */
function PeopleField({
  candidates,
  value,
  onValueChange,
  disabled,
  autoFocus,
  container,
  onOpenChange,
}: Readonly<{
  candidates: WorkspaceMember[];
  value: WorkspaceMember[];
  onValueChange: (people: WorkspaceMember[]) => void;
  disabled?: boolean;
  autoFocus?: boolean;
  /** The dialog's content, where the list opens (see `ComboboxContent`). */
  container: HTMLElement | null;
  onOpenChange: (open: boolean) => void;
}>) {
  const { t } = useI18n();
  const ts = t.welddrive.share;
  const anchor = useComboboxAnchor();
  return (
    <Combobox
      multiple
      autoHighlight
      items={candidates}
      value={value}
      onValueChange={onValueChange}
      itemToStringLabel={(m: WorkspaceMember) => `${m.name ?? ''} ${m.email ?? ''}`}
      isItemEqualToValue={(a: WorkspaceMember, b: WorkspaceMember) => a.userId === b.userId}
      onOpenChange={onOpenChange}
      disabled={disabled}
    >
      {/* 28px chips, 3px from the field's border all round; the field stays 36px, as the role select beside it. */}
      <ComboboxChips ref={anchor} className="gap-1 py-0.75 has-data-[slot=combobox-chip]:px-0.75">
        <ComboboxValue>
          {(people: WorkspaceMember[]) =>
            people.map((person) => (
              // An 18px avatar before the name, 5px in from the chip's edge as from its top and bottom.
              <ComboboxChip
                key={person.userId}
                className="h-7 max-w-full gap-1.5 pl-1.25 text-sm has-data-[slot=combobox-chip-remove]:pr-0.5"
              >
                <PersonAvatar person={memberPerson(person)} size="small" />
                <span className="truncate">{memberLabel(person)}</span>
              </ComboboxChip>
            ))
          }
        </ComboboxValue>
        <ComboboxChipsInput
          placeholder={value.length > 0 ? undefined : ts.addPeople}
          aria-label={ts.addPeople}
          autoFocus={autoFocus}
          className={value.length > 0 ? 'pl-1' : undefined}
        />
      </ComboboxChips>
      <ComboboxContent anchor={anchor} container={container}>
        <ComboboxEmpty>{ts.noTeammates}</ComboboxEmpty>
        <ComboboxList>
          {(member: WorkspaceMember) => (
            <ComboboxItem key={member.userId} value={member}>
              {/* 32px, as tall as the name and email beside it. */}
              <PersonAvatar person={memberPerson(member)} size="large" />
              <div className="min-w-0 flex-1">
                <p className="truncate">{memberLabel(member)}</p>
                {member.name && member.email && <p className="truncate text-xs text-muted-foreground">{member.email}</p>}
              </div>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

/**
 * Who can open it besides the people listed, as a select. Under it, only
 * when a folder above narrows it: that the folder wins.
 */
function GeneralAccessField({
  sharing,
  canManage,
  disabled,
  onChange,
}: Readonly<{
  sharing: DriveItemSharing;
  canManage: boolean;
  disabled: boolean;
  onChange: (access: DriveGeneralAccess) => void;
}>) {
  const { t } = useI18n();
  const ts = t.welddrive.share;
  // Named by the role everyone in the workspace gets.
  const labels: Record<DriveGeneralAccess, string> = {
    workspace_edit: ts.roles.editor,
    workspace_view: ts.roles.viewer,
    restricted: ts.generalAccessOptions.restricted,
  };
  return (
    <FieldSet>
      <FieldLegend>{ts.generalAccess}</FieldLegend>
      <Select
        value={canManage ? sharing.generalAccess : sharing.effectiveGeneralAccess}
        onValueChange={(v) => onChange(v as DriveGeneralAccess)}
        disabled={!canManage || disabled}
      >
        <SelectTrigger className="w-fit" aria-label={ts.generalAccess}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="start">
          {DRIVE_GENERAL_ACCESS.map((access) => (
            <SelectItem key={access} value={access}>
              {labels[access]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {sharing.effectiveGeneralAccess !== sharing.generalAccess && (
        <FieldDescription className="text-amber-700 dark:text-amber-400">{ts.restrictedByFolder}</FieldDescription>
      )}
    </FieldSet>
  );
}

/** The first view: add people, who has access and how, and the rows that open the other views. */
function MainView({
  title,
  link,
  item,
  sharing,
  loading,
  failed,
  onRetry,
  container,
  onPickerOpenChange,
  onInvite,
  onPublicLink,
  onExport,
  onLeft,
}: Readonly<{
  /** "Share document", or "Share folder" for a folder. */
  title: string;
  link: string | null;
  item: DriveItemRef | null;
  sharing: DriveItemSharing | undefined;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  container: HTMLElement | null;
  onPickerOpenChange: (open: boolean) => void;
  onInvite: (people: WorkspaceMember[]) => void;
  onPublicLink: () => void;
  /** Opens the Export view; unset when the module has nothing to export. */
  onExport?: () => void;
  onLeft: () => void;
}>) {
  const { t } = useI18n();
  const ts = t.welddrive.share;
  const { user } = useUser();
  const share = useShareDriveItem();
  const unshare = useUnshareDriveItem();
  const setGeneralAccess = useSetDriveGeneralAccess();
  const candidates = useShareCandidates(sharing);
  const canManage = !!sharing && sharing.accessRole !== 'viewer';
  // Only a file that may get a public link offers the row that opens it.
  const publicFileId = canManage && item?.kind === 'file' ? item.id : null;
  const publicLink = useDrivePublicLink(publicFileId);
  const busy = share.isPending || unshare.isPending || setGeneralAccess.isPending;

  const handleRoleChange = (person: DriveSharePerson, role: DriveShareRole) => {
    if (!item) return;
    share.mutate(
      { item, userId: person.userId, role },
      {
        onSuccess: () => toast.success(t.welddrive.toasts.accessUpdated),
        onError: () => toast.error(t.welddrive.toasts.failedToUpdateAccess),
      },
    );
  };

  const handleRemove = (person: DriveSharePerson) => {
    if (!item) return;
    const leaving = person.userId === user?.id;
    unshare.mutate(
      { item, userId: person.userId },
      {
        onSuccess: () => {
          if (leaving) {
            toast.success(t.welddrive.toasts.leftSharedItem);
            onLeft();
          } else {
            toast.success(t.welddrive.toasts.accessRemoved.replace('{name}', personLabel(person)));
          }
        },
        onError: () => toast.error(t.welddrive.toasts.failedToUpdateAccess),
      },
    );
  };

  const handleGeneralAccess = (generalAccess: DriveGeneralAccess) => {
    if (!item || !sharing || generalAccess === sharing.generalAccess) return;
    setGeneralAccess.mutate(
      { item, generalAccess },
      {
        onSuccess: () => toast.success(t.welddrive.toasts.accessUpdated),
        onError: () => toast.error(t.welddrive.toasts.failedToUpdateAccess),
      },
    );
  };

  return (
    <>
      <ViewHeader title={title} />

      {/* The field, the two sections and the buttons, each 28px apart. */}
      <div className="flex flex-col gap-7">
        {!item && <p className="text-sm text-muted-foreground">{ts.moduleFile}</p>}
        {item && loading && <InlineSpinner />}
        {item && failed && <ErrorState message={ts.loadFailed} onRetry={onRetry} />}
        {sharing && canManage && (
          <PeopleField
            candidates={candidates}
            value={[]}
            onValueChange={(people) => people.length > 0 && onInvite(people)}
            disabled={busy}
            container={container}
            onOpenChange={onPickerOpenChange}
          />
        )}
        {sharing && (
          <FieldSet>
            <FieldLegend>{ts.peopleWithAccess}</FieldLegend>
            {/* A long list scrolls by itself, so the title and Done stay on screen. The margins and
                padding leave room for the focus ring of the role menus, which the scroll box would cut. */}
            <div className="-m-1 max-h-[max(9rem,calc(100dvh-30rem))] overflow-y-auto p-1">
              <DriveAccessList
                sharing={sharing}
                size="lg"
                editable={canManage}
                onRoleChange={handleRoleChange}
                onRemove={handleRemove}
                disabled={busy}
              />
            </div>
          </FieldSet>
        )}
        {sharing && (
          <GeneralAccessField
            sharing={sharing}
            canManage={canManage}
            disabled={busy}
            onChange={handleGeneralAccess}
          />
        )}

        {/* Done closes the window, so on a phone it is the last of the buttons under each other too. */}
        <DialogFooter className="flex-col sm:flex-row">
          <div className="flex flex-wrap gap-2 sm:mr-auto">
            {link && <CopyLink link={link} />}
            {publicLink.data?.linkable && (
              <Button variant="outline" onClick={onPublicLink}>
                <Globe />
                {t.welddrive.publicLink.title}
              </Button>
            )}
            {onExport && (
              <Button variant="outline" onClick={onExport}>
                {ts.export}
              </Button>
            )}
          </div>
          <DialogClose asChild>
            <Button>{ts.done}</Button>
          </DialogClose>
        </DialogFooter>
      </div>
    </>
  );
}

/** Export: send a link (copy it, or invite people) and the module's download choices. */
function ExportView({
  link,
  audience,
  onInvite,
  downloads,
  onDownloaded,
  onBack,
}: Readonly<{
  link: string | null;
  /** Who the link opens for, under Copy link. */
  audience: string;
  /** Opens the invite view; unset for someone who may not add people. */
  onInvite?: () => void;
  downloads: ShareDownload[];
  onDownloaded: () => void;
  onBack: () => void;
}>) {
  const { t } = useI18n();
  const ts = t.welddrive.share;
  const sendId = useId();
  const downloadId = useId();
  return (
    <>
      <ViewHeader title={ts.export} onBack={onBack} />
      {(link || onInvite) && (
        <Field aria-labelledby={sendId}>
          <FieldTitle id={sendId}>{ts.sendLink}</FieldTitle>
          <div className="flex flex-wrap gap-2">
            {link && <CopyLink link={link} />}
            {onInvite && (
              <Button variant="outline" onClick={onInvite}>
                <Users />
                {ts.invitePeople}
              </Button>
            )}
          </div>
          {link && <FieldDescription>{audience}</FieldDescription>}
        </Field>
      )}
      <Field aria-labelledby={downloadId}>
        <FieldTitle id={downloadId}>{ts.downloadAs}</FieldTitle>
        <div className="flex flex-col gap-2">
          {downloads.map((option) => (
            <Button
              key={option.label}
              variant="outline"
              className="w-full justify-start"
              onClick={() => {
                option.onSelect();
                onDownloaded();
              }}
            >
              {option.icon}
              {option.label}
              <Download className="ml-auto" />
            </Button>
          ))}
        </div>
      </Field>
    </>
  );
}

/**
 * Add the picked people with one role, from the field the first view handed
 * them over in. "Notify people" (on, as in Google Docs) sends each of them an
 * in-app notification and a push, with the message as its note.
 */
function InviteView({
  title,
  item,
  sharing,
  people,
  onPeopleChange,
  container,
  onPickerOpenChange,
  onBack,
}: Readonly<{
  /** "Share document", or "Share folder" for a folder. */
  title: string;
  item: DriveItemRef;
  sharing: DriveItemSharing | undefined;
  people: WorkspaceMember[];
  onPeopleChange: (people: WorkspaceMember[]) => void;
  container: HTMLElement | null;
  onPickerOpenChange: (open: boolean) => void;
  onBack: () => void;
}>) {
  const { t } = useI18n();
  const ts = t.welddrive.share;
  const share = useShareDriveItem();
  const candidates = useShareCandidates(sharing);
  const [role, setRole] = useState<DriveShareRole>('viewer');
  const [notify, setNotify] = useState(true);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const notifyId = useId();

  const send = async () => {
    setSending(true);
    const note = notify ? message.trim() || undefined : undefined;
    const results = await Promise.allSettled(
      people.map((person) => share.mutateAsync({ item, userId: person.userId, role, notify, message: note })),
    );
    setSending(false);
    const added = people.filter((_, i) => results[i].status === 'fulfilled');
    if (added.length > 0) toast.success(t.welddrive.toasts.sharedWith.replace('{name}', added.map(memberLabel).join(', ')));
    if (added.length < people.length) {
      toast.error(t.welddrive.toasts.failedToShare);
      onPeopleChange(people.filter((person) => !added.includes(person)));
      return;
    }
    onBack();
  };

  return (
    <>
      <ViewHeader title={title} onBack={onBack} />
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <PeopleField
            candidates={candidates}
            value={people}
            onValueChange={onPeopleChange}
            disabled={sending}
            autoFocus
            container={container}
            onOpenChange={onPickerOpenChange}
          />
        </div>
        <Select value={role} onValueChange={(v) => setRole(v as DriveShareRole)} disabled={sending}>
          <SelectTrigger className="w-auto" aria-label={ts.roleLabel}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {(['viewer', 'editor'] as const).map((option) => (
              <SelectItem key={option} value={option} description={ts.roleDescriptions[option]}>
                {ts.roles[option]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {/* `w-fit`: the label fills the row otherwise, and a click beside the text would tick the box. */}
      <Field orientation="horizontal" className="w-fit">
        <Checkbox
          id={notifyId}
          checked={notify}
          onCheckedChange={(checked) => setNotify(checked === true)}
          disabled={sending}
        />
        <FieldLabel htmlFor={notifyId}>{ts.notifyPeople}</FieldLabel>
      </Field>
      {notify && (
        <Textarea
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          placeholder={ts.message}
          aria-label={ts.message}
          maxLength={DRIVE_SHARE_MESSAGE_MAX}
          disabled={sending}
          // Four lines to start; it grows with the note, and a long one scrolls
          // instead of pushing the dialog off screen.
          className="min-h-24 max-h-40"
        />
      )}
      <DialogFooter>
        <Button variant="outline" onClick={onBack} disabled={sending}>
          {t.common.actions.cancel}
        </Button>
        <Button onClick={() => void send()} disabled={people.length === 0 || sending}>
          {sending && <Loader2 className="animate-spin" />}
          {ts.shareButton}
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * Share a Drive file or folder: add teammates as viewers or editors, change
 * or remove them, set general access, copy the in-app link, and give a file
 * a public link that opens without signing in. A folder's
 * sharing reaches everything in it. Rules: `@weldsuite/core-domain/drive-access`.
 *
 * Laid out like Google Docs' share dialog, in stock shadcn parts: the title
 * (Share and the item's name) with close,
 * a field to add people that hands them over to a view of their own, People
 * with access, General access, and a footer with Copy link, the public link
 * and Export (when the module passes `downloads`), which open views of their
 * own, and Done.
 */
export function ShareDialog({ target: openTarget, onOpenChange, downloads }: Readonly<ShareDialogProps>) {
  const { t, format } = useI18n();
  const [view, setView] = useState<View>('main');
  // Where the invite view's back arrow and Cancel return to: the view it was opened from.
  const [inviteFrom, setInviteFrom] = useState<View>('main');
  const [invitees, setInvitees] = useState<WorkspaceMember[]>([]);
  // The people list opens inside the dialog; while it is open, Escape closes the list, not the dialog.
  const [pickerOpen, setPickerOpen] = useState(false);
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  // The dialog fades out after `target` turns null: keep showing what it shared
  // until then, not an empty title. A new target starts on the first view.
  const [lastTarget, setLastTarget] = useState(openTarget);
  if (openTarget && openTarget !== lastTarget) {
    setLastTarget(openTarget);
    setView('main');
    setInvitees([]);
  }
  const target = openTarget ?? lastTarget;
  const item = sharingItem(target);
  const { data: sharing, isLoading, isError, refetch } = useDriveItemSharing(item);
  const link = targetLink(target);
  const title = format(t.welddrive.share.title, { name: targetName(target) });
  const canManage = !!sharing && sharing.accessRole !== 'viewer';
  const hasDownloads = !!downloads && downloads.length > 0;

  const show = (next: View) => {
    setView(next);
    setInvitees([]);
    setPickerOpen(false);
  };
  const invite = (people: WorkspaceMember[], from: View) => {
    setInvitees(people);
    setInviteFrom(from);
    setView('invite');
    setPickerOpen(false);
  };

  const body = () => {
    if (view === 'invite' && item) {
      return (
        <InviteView
          title={title}
          item={item}
          sharing={sharing}
          people={invitees}
          onPeopleChange={setInvitees}
          container={content}
          onPickerOpenChange={setPickerOpen}
          onBack={() => show(inviteFrom)}
        />
      );
    }
    if (view === 'export' && downloads && hasDownloads) {
      return (
        <ExportView
          link={link}
          audience={t.welddrive.share.linkAudience[sharing?.effectiveGeneralAccess ?? 'restricted']}
          onInvite={item && canManage ? () => invite([], 'export') : undefined}
          downloads={downloads}
          onDownloaded={() => onOpenChange(false)}
          onBack={() => show('main')}
        />
      );
    }
    if (view === 'publicLink' && item?.kind === 'file') {
      return (
        <>
          <ViewHeader title={t.welddrive.publicLink.title} onBack={() => show('main')} />
          <PublicLinkSection fileId={item.id} embedded />
        </>
      );
    }
    return (
      <MainView
        title={title}
        link={link}
        item={item}
        sharing={sharing}
        loading={isLoading}
        failed={isError}
        onRetry={() => void refetch()}
        container={content}
        onPickerOpenChange={setPickerOpen}
        onInvite={(people) => invite(people, 'main')}
        onPublicLink={() => show('publicLink')}
        onExport={hasDownloads ? () => show('export') : undefined}
        onLeft={() => onOpenChange(false)}
      />
    );
  };

  return (
    <Dialog open={!!openTarget} onOpenChange={onOpenChange}>
      {/* Nothing is focused on open, so no button shows a focus ring; Tab still starts in the dialog. */}
      <DialogContent
        ref={setContent}
        showCloseButton={false}
        // A window too short for the dialog (a phone on its side) scrolls it as a whole.
        className="outline-none [@media(max-height:560px)]:max-h-[calc(100dvh-1rem)] [@media(max-height:560px)]:overflow-y-auto"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
        }}
        onEscapeKeyDown={(e) => {
          if (pickerOpen) e.preventDefault();
        }}
      >
        <DialogDescription className="sr-only">{targetDescription(target, t.welddrive.share)}</DialogDescription>
        {body()}
      </DialogContent>
    </Dialog>
  );
}
