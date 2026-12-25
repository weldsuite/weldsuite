import { useMemo, useState } from 'react';
import { Check, ChevronDown, UserPlus, Users, X } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@weldsuite/ui/components/tabs';
import { InviteeAge, NO_AGE_ANSWER, ageFields, missingAgeAnswer } from '@/components/invitee-age';
import { MemberAvatar } from '@/components/member-avatar';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '@weldsuite/ui/components/command';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { useAppApiClient } from '@/lib/api/use-app-api';
import {
  useAddChannelMembers,
  useChannel,
  useChannelMembers,
  useWorkspaceMembers,
} from '@/hooks/queries/use-weldchat-queries';
import { useI18n } from '@/lib/i18n/provider';
import { useTranslations } from '@weldsuite/i18n/client';
import { availableInviteTabs, isValidEmail, type InviteTab } from './invite-validation';

interface InvitePeopleDialogProps {
  channelId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type Tab = InviteTab;

function extractErrorMessage(err: unknown): string | undefined {
  if (err instanceof Error) return err.message;
  if (typeof err === 'object' && err !== null && 'error' in err) {
    const inner = (err as { error?: unknown }).error;
    if (typeof inner === 'object' && inner !== null && 'message' in inner) {
      const msg = (inner as { message?: unknown }).message;
      if (typeof msg === 'string') return msg;
    }
  }
  return undefined;
}

export function InvitePeopleDialog({ channelId, open, onOpenChange }: Readonly<InvitePeopleDialogProps>) {
  const st = useTranslations();
  const { data: channelData } = useChannel(channelId);
  const channel = channelData?.data;
  const isPrivate = channel?.type === 'private';
  const canInviteExternal = useCan('team:invite_external');

  // Public channels don't expose the "Members" tab — everyone in the
  // workspace can already join. Default to the first available tab. With the
  // Agents tab gone, a public channel leaves only "Guest", and a caller
  // without `team:invite_external` has nothing to show at all — ChannelPeopleTab
  // hides its Invite button in that case, but guard here too so the dialog can
  // never render an empty tab strip.
  const initialTab: Tab = isPrivate ? 'members' : 'guest';
  const [tab, setTab] = useState<Tab>(initialTab);
  const tabs = availableInviteTabs({ isPrivate, canInviteExternal });
  const hasAnyTab = tabs.length > 0;
  // The header names only what the dialog can actually do: public channels have
  // no Members tab, and Guest needs `team:invite_external`.
  const singleTabDescription = tabs[0] === 'guest'
    ? 'sweep.weldchat.invitePeople.descriptionGuest'
    : 'sweep.weldchat.invitePeople.descriptionMembers';
  const description = st(tabs.length > 1 ? 'sweep.weldchat.invitePeople.descriptionBoth' : singleTabDescription);

  const handleOpenChange = (next: boolean) => {
    onOpenChange(next);
    if (!next) setTab(initialTab);
  };

  if (!hasAnyTab) return null;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserPlus className="h-4 w-4" />
            {st('sweep.entities.invitePeople')}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="gap-3">
          <TabsList className="w-full h-9 bg-muted/60">
            {isPrivate && (
              <TabsTrigger value="members" className="gap-1.5">
                <Users className="h-3.5 w-3.5" />
                {st('sweep.entities.membersLabel')}
              </TabsTrigger>
            )}
            {canInviteExternal && (
              <TabsTrigger value="guest" className="gap-1.5">
                <UserPlus className="h-3.5 w-3.5" />
                {st('sweep.entities.guestLabel')}
              </TabsTrigger>
            )}
          </TabsList>

          {isPrivate && (
            <TabsContent value="members" className="mt-0">
              <MembersTab channelId={channelId} onDone={() => handleOpenChange(false)} />
            </TabsContent>
          )}
          {canInviteExternal && (
            <TabsContent value="guest" className="mt-0">
              <GuestTab channelId={channelId} onDone={() => handleOpenChange(false)} />
            </TabsContent>
          )}
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

// ─── Members tab — add existing workspace people ───────────────────────────

function MembersTab({ channelId, onDone }: Readonly<{ channelId: string; onDone: () => void }>) {
  const st = useTranslations();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const { data: membersData } = useChannelMembers(channelId);
  const { data: workspaceData, isLoading } = useWorkspaceMembers();
  const { mutate: addMembers, isPending } = useAddChannelMembers();

  const existingIds = useMemo(
    () => new Set((membersData?.data ?? []).map((m) => m.userId)),
    [membersData],
  );
  const inviteable = useMemo(
    () => (workspaceData?.data ?? []).filter((m) => !existingIds.has(m.userId)),
    [workspaceData, existingIds],
  );
  const selectedRows = useMemo(
    () => (workspaceData?.data ?? []).filter((m) => selected.has(m.userId)),
    [workspaceData, selected],
  );

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const handleInvite = () => {
    if (selected.size === 0) return;
    addMembers(
      { channelId, userIds: [...selected] },
      {
        onSuccess: () => {
          setSelected(new Set());
          onDone();
        },
      },
    );
  };

  let pickerLabel: string;
  if (selected.size === 0) {
    pickerLabel = st('sweep.entities.selectPeople');
  } else {
    pickerLabel = st(
      selected.size === 1
        ? 'sweep.entities.peopleSelectedSingular'
        : 'sweep.entities.peopleSelectedPlural',
      { count: selected.size },
    );
  }

  let emptyLabel: string;
  if (isLoading) {
    emptyLabel = st('sweep.entities.loadingEllipsis');
  } else if (inviteable.length === 0) {
    emptyLabel = st('sweep.entities.everyoneAlreadyInChannel');
  } else {
    emptyLabel = st('sweep.entities.noMatch');
  }

  return (
    <div className="space-y-3">
      <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            role="combobox"
            className="w-full justify-between font-normal"
          >
            <span className={selected.size === 0 ? 'text-muted-foreground' : ''}>
              {pickerLabel}
            </span>
            <ChevronDown className="h-4 w-4 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="p-0 w-[var(--radix-popover-trigger-width)]" align="start">
          <Command>
            <CommandInput placeholder={st('sweep.entities.searchPeoplePlaceholder')} />
            <CommandList className="max-h-[280px]">
              <CommandEmpty>
                {emptyLabel}
              </CommandEmpty>
              {inviteable.map((m) => {
                const isSelected = selected.has(m.userId);
                return (
                  <CommandItem
                    key={m.userId}
                    value={`${m.name ?? ''} ${m.email ?? ''}`}
                    onSelect={() => toggle(m.userId)}
                    className="flex items-center gap-2.5 py-2.5"
                  >
                    <MemberAvatar
                      userId={m.userId}
                      name={m.name}
                      email={m.email}
                      picture={m.picture}
                      className="h-7 w-7 shrink-0"
                      fallbackClassName="text-[9px]"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium truncate">{m.name || m.email}</div>
                      {m.name && m.email && (
                        <p className="text-[11px] text-muted-foreground truncate">{m.email}</p>
                      )}
                    </div>
                    {isSelected && <Check className="h-4 w-4 text-primary shrink-0" />}
                  </CommandItem>
                );
              })}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>

      {selectedRows.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selectedRows.map((m) => (
            <Badge key={m.userId} variant="secondary" className="gap-1 pl-2 pr-1 py-1">
              <span className="text-xs">{m.name || m.email}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => toggle(m.userId)}
                className="rounded-sm hover:bg-muted-foreground/10 p-0.5"
                aria-label={st('sweep.entities.removeNamed', { name: m.name || m.email })}
              >
                <X className="h-3 w-3" />
              </Button>
            </Badge>
          ))}
        </div>
      )}

      <DialogFooter>
        <Button variant="ghost" onClick={onDone} disabled={isPending}>
          {st('sweep.entities.cancel')}
        </Button>
        <Button onClick={handleInvite} disabled={selected.size === 0 || isPending}>
          {isPending ? st('sweep.entities.adding') : `${st('sweep.entities.add')} ${selected.size || ''}`.trim()}
        </Button>
      </DialogFooter>
    </div>
  );
}

// ─── Guest tab — invite by email ───────────────────────────────────────────

interface InviteResponse {
  data?: {
    memberId: string;
    memberType: 'INTERNAL' | 'EXTERNAL_GUEST';
    activated: boolean;
  };
}

function GuestTab({ channelId, onDone }: Readonly<{ channelId: string; onDone: () => void }>) {
  const { t } = useI18n();
  const st = useTranslations();
  const ts = t.weldchat.inviteExternal;
  const { getClient } = useAppApiClient();
  const { mutateAsync: addMembers } = useAddChannelMembers();
  const qc = useQueryClient();

  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [emailTouched, setEmailTouched] = useState(false);
  // A private workspace asks everyone's age, and a parent's or guardian's permission for a child.
  const { data: asksAge = false } = useQuery({
    queryKey: ['member-limits', 'asks-age'],
    queryFn: async () => {
      const client = await getClient();
      const res = await client.get<{ data?: { asksAge?: boolean } }>('/member-limits');
      return res.data?.asksAge === true;
    },
  });
  const [age, setAge] = useState(NO_AGE_ANSWER);
  const emailValid = isValidEmail(email);
  const showEmailError = emailTouched && email.trim() !== '' && !emailValid;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailValid || !name.trim()) return;
    const unanswered = asksAge ? missingAgeAnswer(age) : null;
    if (unanswered) {
      const { ageMissing, consentMissing } = t.common.inviteMember.guardian;
      setError(unanswered === 'age' ? ageMissing : consentMissing);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const client = await getClient();
      const res = await client.post<InviteResponse>('/team-members/invite', {
        email: email.trim(),
        name: name.trim(),
        memberType: 'EXTERNAL_GUEST',
        ...(asksAge ? ageFields(age) : {}),
      });
      const data = res?.data;
      if (!data) throw new Error('Empty response');
      if (data.activated) {
        await addMembers({ channelId, userIds: [data.memberId] });
        await qc.invalidateQueries({ queryKey: ['installed-apps'] });
        toast.success(st('sweep.weldchat.inviteExternal.addedToChannel', { name: name.trim() }));
      } else {
        toast.success(
          ts.pending,
        );
      }
      setEmail('');
      setName('');
      setAge(NO_AGE_ANSWER);
      onDone();
    } catch (err) {
      const msg = extractErrorMessage(err) || ts.genericError;
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <p className="text-xs text-muted-foreground">
        {ts.description}
      </p>
      <div className="space-y-2">
        <Label htmlFor="invite-people-name">{ts.nameLabel}</Label>
        <Input
          id="invite-people-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={ts.namePlaceholder}
          autoFocus
          required
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="invite-people-email">{ts.emailLabel}</Label>
        <Input
          id="invite-people-email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onBlur={() => setEmailTouched(true)}
          placeholder={ts.emailPlaceholder}
          aria-invalid={showEmailError ? true : undefined}
          aria-describedby={showEmailError ? 'invite-people-email-error' : undefined}
          required
        />
        {showEmailError && (
          <p id="invite-people-email-error" className="text-sm text-destructive">
            {st('sweep.weldchat.invitePeople.invalidEmail')}
          </p>
        )}
      </div>
      {asksAge && <InviteeAge name={name} value={age} onChange={setAge} disabled={submitting} />}
      {error && <p className="text-sm text-destructive">{error}</p>}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone} disabled={submitting}>
          {ts.cancel}
        </Button>
        <Button type="submit" disabled={submitting || !emailValid || !name.trim()}>
          {submitting ? ts.submitting : ts.submit}
        </Button>
      </DialogFooter>
    </form>
  );
}
