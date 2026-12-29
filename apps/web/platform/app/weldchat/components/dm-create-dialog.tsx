import { useState, useMemo } from 'react';
import type { KeyboardEvent } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Button } from '@weldsuite/ui/components/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@weldsuite/ui/components/command';
import { ArrowDown, ArrowUp, Check } from 'lucide-react';
import {
  useCreateDm,
  useWorkspaceMembers,
} from '@/hooks/queries/use-weldchat-queries';
import { useDmLink } from '@/hooks/weldchat/use-dm-link';
import { useNavigate } from '@tanstack/react-router';
import { useI18n } from '@/lib/i18n/provider';
import { useAuth } from '@/lib/auth';
import { inviteesLast, isPendingInvitee } from '../lib/dm-availability';
import { MemberAvatar } from '@/components/member-avatar';

interface DmCreateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * `group` asks for two or more people and always makes a group (New group);
   * `message`, the default, opens a one-on-one chat with one person picked, a
   * group with more.
   */
  mode?: 'message' | 'group';
}

/** People a group needs besides you. */
const GROUP_MIN_PEOPLE = 2;

interface DmMember {
  id: string;
  userId?: string;
  name?: string;
  email?: string;
  picture?: string;
  status?: string;
}

const memberKey = (m: DmMember) => m.userId || m.id;

/** Small keycap used in the footer navigation hint. */
function KeyCap({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <span className="inline-flex size-5 items-center justify-center rounded-[5px] border border-border bg-muted/50 text-muted-foreground">
      {children}
    </span>
  );
}

export function DmCreateDialog({ open, onOpenChange, mode = 'message' }: Readonly<DmCreateDialogProps>) {
  const isGroup = mode === 'group';
  const { t } = useI18n();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  // cmdk's highlighted row (its value is the member key).
  const [highlightedId, setHighlightedId] = useState('');
  const navigate = useNavigate();
  const dmLink = useDmLink();
  const { data: membersData } = useWorkspaceMembers();
  const { userId: currentUserId } = useAuth();
  const { mutate: createDm, isPending } = useCreateDm();

  // Invitees stay findable but come last and can't be picked: they can be
  // messaged once they accept (chat-api refuses a DM before then).
  // A group is you and two or more others, so it doesn't list you; a message
  // to yourself is fine.
  const members = useMemo<DmMember[]>(() => {
    const all = inviteesLast(membersData?.data || []);
    return isGroup ? all.filter((m) => memberKey(m) !== currentUserId) : all;
  }, [membersData, isGroup, currentUserId]);

  const toggleMember = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const startConversation = (userIds: string[]) => {
    if (userIds.length === 0 || isPending) return;

    if (isGroup && userIds.length < GROUP_MIN_PEOPLE) return;

    // 1:1 DM — open the one you have, or start it by the person's id
    if (userIds.length === 1) {
      onOpenChange(false);
      setSelectedIds([]);
      void navigate(dmLink(userIds[0]));
      return;
    }

    // Group DM (3+ participants) — use POST /chat/dm
    createDm(
      { userIds },
      {
        onSuccess: (data) => {
          onOpenChange(false);
          setSelectedIds([]);
          const channelId = data?.data?.id;
          if (channelId) {
            void navigate({
              to: '/weldchat/$channelId',
              params: { channelId },
            });
          }
        },
      }
    );
  };

  // Enter starts the conversation (same as the button) instead of toggling
  // the row: with the current selection, or the highlighted person
  // when nothing is selected yet. Clicking a row toggles it.
  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    // A group still short of people: Enter picks the highlighted person.
    if (isGroup && selectedIds.length < GROUP_MIN_PEOPLE) return;
    e.preventDefault(); // cmdk skips its own Enter handling when prevented
    startConversation(selectedIds.length > 0 ? selectedIds : highlightedId ? [highlightedId] : []);
  };

  const canStart = isGroup
    ? selectedIds.length >= GROUP_MIN_PEOPLE && !isPending
    : (selectedIds.length > 0 || !!highlightedId) && !isPending;
  let submitLabel = isGroup ? t.weldchat.dmCreate.createGroup : t.weldchat.dmCreate.startConversation;
  if (isPending) submitLabel = t.weldchat.dmCreate.creating;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Close button: 28x28 (p-1.5 around the 16px icon), nudged in 2px so its center stays put. */}
      <DialogContent
        className="gap-0 overflow-hidden p-0 outline-none sm:max-w-[540px] [&_[data-slot=dialog-close]]:top-3.5 [&_[data-slot=dialog-close]]:right-3.5 [&_[data-slot=dialog-close]]:p-1.5"
        // Radix links the description itself; the message dialog has none.
        {...(isGroup ? {} : { 'aria-describedby': undefined })}
      >
        <DialogHeader className="px-4 pb-4 pt-5">
          <DialogTitle>{isGroup ? t.weldchat.dmCreate.groupTitle : t.weldchat.dmCreate.title}</DialogTitle>
          {isGroup && <DialogDescription>{t.weldchat.dmCreate.groupDescription}</DialogDescription>}
        </DialogHeader>
        {/* Search is a standalone field (shadcn Input look) rather than a
            full-width strip joined to the header and list. */}
        <Command
          value={highlightedId}
          onValueChange={setHighlightedId}
          onKeyDown={handleKeyDown}
          className="overflow-hidden rounded-none bg-transparent [&_[data-slot=command-input-wrapper]]:mx-4 [&_[data-slot=command-input-wrapper]]:rounded-md [&_[data-slot=command-input-wrapper]]:border [&_[data-slot=command-input-wrapper]]:border-input [&_[data-slot=command-input-wrapper]]:shadow-xs [&_[data-slot=command-input-wrapper]]:transition-[color,box-shadow] dark:[&_[data-slot=command-input-wrapper]]:bg-input/30 [&_[data-slot=command-input-wrapper]:focus-within]:border-ring [&_[data-slot=command-input-wrapper]:focus-within]:ring-[3px] [&_[data-slot=command-input-wrapper]:focus-within]:ring-ring/50"
        >
          <CommandInput placeholder={t.weldchat.dmCreate.searchPeople} autoFocus />
          <CommandList className="mt-2">
            <CommandEmpty>{t.weldchat.dmCreate.noResults}</CommandEmpty>
            <CommandGroup
              heading={t.weldchat.dmCreate.people}
              className="px-2 pb-2 pt-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider"
            >
              {members.map((member) => {
                const id = memberKey(member);
                const isSelected = selectedIds.includes(id);
                const isInvited = isPendingInvitee(member);
                return (
                  <CommandItem
                    key={id}
                    value={id}
                    keywords={[member.name ?? '', member.email ?? '']}
                    disabled={isInvited}
                    onSelect={() => toggleMember(id)}
                    className="gap-2 rounded-md px-2 py-2"
                  >
                    <MemberAvatar
                      userId={member.userId || member.id}
                      name={member.name}
                      email={member.email}
                      picture={member.picture}
                      className="size-5 flex-shrink-0"
                      fallbackClassName="text-[10px]"
                    />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                      {member.name || member.email}
                    </span>
                    {/* Check sits before the email so the email's position
                        doesn't shift when a row is selected. */}
                    {isSelected && <Check className="size-4 text-primary" />}
                    {isInvited && (
                      <span className="mr-1 flex-shrink-0 text-[13px] text-muted-foreground">
                        {t.weldchat.dmCreate.invited}
                      </span>
                    )}
                    {!isInvited && member.name && member.email && (
                      <span className="mr-1 min-w-0 max-w-[55%] truncate text-right text-[13px] text-muted-foreground">
                        {member.email}
                      </span>
                    )}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
        <div className="flex items-center justify-between border-t px-3 py-2">
          <div className="flex items-center gap-1 text-sm text-muted-foreground">
            <KeyCap><ArrowUp className="size-3" /></KeyCap>
            <KeyCap><ArrowDown className="size-3" /></KeyCap>
            <span className="ml-1.5">{t.weldchat.dmCreate.navigate}</span>
          </div>
          <Button
            onClick={() => startConversation(selectedIds.length > 0 ? selectedIds : [highlightedId])}
            disabled={!canStart}
            className="shadow-xs"
          >
            {submitLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
