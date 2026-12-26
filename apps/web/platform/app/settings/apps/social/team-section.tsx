import { useMemo, useState } from 'react';
import { Users, Plus, Trash2 } from 'lucide-react';
import { useI18n } from '@/lib/i18n/provider';
import { useTranslations } from '@weldsuite/i18n/client';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent } from '@weldsuite/ui/components/card';
import { Label } from '@weldsuite/ui/components/label';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@weldsuite/ui/components/dialog';
import {
  useSocialTeam,
  useCreateSocialTeamMember,
  useDeleteSocialTeamMember,
} from '@/hooks/queries/use-social-queries';
import { useWorkspaceMemberDirectory, type WorkspaceMember } from '@/hooks/queries/use-settings-queries';
import { RecordPickerMenu, type RecordPickerOption } from '@/components/objects/_shared/record-picker-menu';
import type { SocialTeamMember } from '@weldsuite/app-api-client/domains/social';
import { toastError } from '@/app/social/lib/feedback';
import { SettingsTabListSkeleton } from '../skeletons';

/** Who can be added: active members of the workspace itself (no guests) who aren't in the team yet. */
function invitableMembers(directory: readonly WorkspaceMember[], team: readonly SocialTeamMember[]) {
  const taken = new Set(team.map((member) => member.userId));
  return directory.filter(
    (member) =>
      !!member.userId &&
      !taken.has(member.userId) &&
      member.memberType !== 'EXTERNAL_GUEST' &&
      (!member.status || member.status.toUpperCase() === 'ACTIVE'),
  );
}

/** The searchable list of members the invite dialog picks one from. */
function MemberPicker({
  team,
  value,
  onChange,
}: Readonly<{ team: readonly SocialTeamMember[]; value: string; onChange: (member: WorkspaceMember) => void }>) {
  const st = useTranslations();
  const [search, setSearch] = useState('');
  const query = useWorkspaceMemberDirectory();
  const members = useMemo(() => invitableMembers(query.data?.data ?? [], team), [query.data, team]);
  const term = search.trim().toLowerCase();
  const options: RecordPickerOption[] = members
    .filter((member) => `${member.name ?? ''} ${member.email ?? ''}`.toLowerCase().includes(term))
    .map((member) => ({
      id: member.userId,
      name: member.name || member.email || member.userId,
      detail: member.name ? member.email : null,
      avatarUrl: member.picture,
    }));

  return (
    <div className="rounded-md border">
      <RecordPickerMenu
        options={options}
        isLoading={query.isLoading}
        loadingLabel={st('sweep.miscA.socialTeam.loadingMembers')}
        emptyLabel={st('sweep.miscA.socialTeam.noMembers')}
        onSelect={(option) => {
          const member = members.find((m) => m.userId === option.id);
          if (member) onChange(member);
        }}
        isChecked={(option) => option.id === value}
        search={{ value: search, onChange: setSearch, placeholder: st('sweep.miscA.socialTeam.searchMembers') }}
      />
    </div>
  );
}

/**
 * The WeldSocial team (Settings → Apps → WeldSocial → Team). What a member may
 * do is decided by their workspace role's post permissions, so the team has no
 * roles of its own.
 */
export function SocialTeamSettings() {
  const { t } = useI18n();
  const st = useTranslations();
  const [dialogOpen, setDialogOpen] = useState(false);
  // The workspace member picked in the invite dialog: their name and email are stored with the row.
  const [picked, setPicked] = useState<WorkspaceMember | null>(null);

  const { data, isLoading } = useSocialTeam();
  const createMember = useCreateSocialTeamMember();
  const deleteMember = useDeleteSocialTeamMember();

  const members = useMemo(() => data?.data ?? [], [data]);

  const openInvite = () => {
    setPicked(null);
    setDialogOpen(true);
  };

  const handleSave = async () => {
    if (!picked) return;
    try {
      await createMember.mutateAsync({
        userId: picked.userId,
        name: picked.name ?? undefined,
        email: picked.email ?? undefined,
      });
      setDialogOpen(false);
    } catch (err) {
      toastError(t.social.messages.teamMemberSaveFailed, err);
    }
  };

  if (isLoading) {
    return <SettingsTabListSkeleton />;
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">{t.social.team.title}</h2>
          <p className="text-sm text-muted-foreground">{t.social.team.permissionsHint}</p>
        </div>
        <Button onClick={openInvite}>
          <Plus className="h-4 w-4 mr-2" />
          {t.social.team.inviteMember}
        </Button>
      </div>

      {members.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-40 text-muted-foreground gap-2">
          <Users className="h-8 w-8 opacity-20" />
          <p className="text-sm">{t.social.team.noTeamMembers}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {members.map((member: SocialTeamMember) => (
            <Card key={member.id}>
              <CardContent className="p-4 flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium">{member.name || member.email}</p>
                  {member.email && member.name && (
                    <p className="text-xs text-muted-foreground">{member.email}</p>
                  )}
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={t.social.team.removeMember}
                  className="text-destructive hover:text-destructive"
                  onClick={() => deleteMember.mutate(member.id)}
                  disabled={deleteMember.isPending}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.social.team.inviteMember}</DialogTitle>
          </DialogHeader>
          <div className="space-y-1.5 py-2">
            <Label>{st('sweep.miscA.socialTeam.member')}</Label>
            <MemberPicker team={members} value={picked?.userId ?? ''} onChange={setPicked} />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialogOpen(false)}>
              {t.social.actions.cancel}
            </Button>
            <Button
              onClick={handleSave}
              disabled={!picked || createMember.isPending}
            >
              {t.social.actions.save}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
