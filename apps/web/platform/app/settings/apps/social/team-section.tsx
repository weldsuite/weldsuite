import { useMemo, useState } from 'react';
import { Users, Plus, Trash2, Edit } from 'lucide-react';
import { useI18n } from '@/lib/i18n/provider';
import { useTranslations } from '@weldsuite/i18n/client';
import { Button } from '@weldsuite/ui/components/button';
import { Badge } from '@weldsuite/ui/components/badge';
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import {
  useSocialTeam,
  useCreateSocialTeamMember,
  useUpdateSocialTeamMember,
  useDeleteSocialTeamMember,
} from '@/hooks/queries/use-social-queries';
import { useWorkspaceMemberDirectory, type WorkspaceMember } from '@/hooks/queries/use-settings-queries';
import { RecordPickerMenu, type RecordPickerOption } from '@/components/objects/_shared/record-picker-menu';
import type { SocialTeamMember } from '@weldsuite/app-api-client/domains/social';
import { toastError } from '@/app/social/lib/feedback';
import { SettingsTabListSkeleton } from '../skeletons';

const roles = ['owner', 'admin', 'manager', 'editor', 'contributor', 'viewer'];

interface MemberForm {
  userId: string;
  role: string;
}

const emptyForm: MemberForm = { userId: '', role: 'editor' };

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

/** Who on the team can work in WeldSocial, and in which role (Settings → Apps → WeldSocial → Team). */
export function SocialTeamSettings() {
  const { t } = useI18n();
  const st = useTranslations();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editMember, setEditMember] = useState<SocialTeamMember | null>(null);
  const [form, setForm] = useState<MemberForm>(emptyForm);
  // The workspace member picked in the invite dialog: their name and email are stored with the row.
  const [picked, setPicked] = useState<WorkspaceMember | null>(null);

  const { data, isLoading } = useSocialTeam();
  const createMember = useCreateSocialTeamMember();
  const updateMember = useUpdateSocialTeamMember();
  const deleteMember = useDeleteSocialTeamMember();

  const members = useMemo(() => data?.data ?? [], [data]);

  const openInvite = () => {
    setEditMember(null);
    setForm(emptyForm);
    setPicked(null);
    setDialogOpen(true);
  };

  const openEdit = (member: SocialTeamMember) => {
    setEditMember(member);
    setForm({ userId: member.userId, role: member.role || 'editor' });
    setDialogOpen(true);
  };

  const handleSave = async () => {
    try {
      if (editMember) {
        await updateMember.mutateAsync({ id: editMember.id, role: form.role });
      } else {
        await createMember.mutateAsync({
          userId: form.userId,
          name: picked?.name ?? undefined,
          email: picked?.email ?? undefined,
          role: form.role,
        });
      }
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
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">{t.social.team.title}</h2>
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
                <Badge variant="outline" className="text-xs capitalize">
                  {t.social.team.roles[member.role as keyof typeof t.social.team.roles] || member.role}
                </Badge>
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => openEdit(member)}>
                    <Edit className="h-4 w-4" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-destructive hover:text-destructive"
                    onClick={() => deleteMember.mutate(member.id)}
                    disabled={deleteMember.isPending}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editMember ? t.social.team.changeRole : t.social.team.inviteMember}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label>{st('sweep.miscA.socialTeam.member')}</Label>
              {editMember ? (
                <p className="text-sm">{editMember.name || editMember.email}</p>
              ) : (
                <MemberPicker
                  team={members}
                  value={form.userId}
                  onChange={(member) => {
                    setPicked(member);
                    setForm((f) => ({ ...f, userId: member.userId }));
                  }}
                />
              )}
            </div>
            <div className="space-y-1.5">
              <Label>{st('sweep.miscA.socialTeam.role')}</Label>
              <Select value={form.role} onValueChange={(v) => setForm((f) => ({ ...f, role: v }))}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {roles.map((r) => (
                    <SelectItem key={r} value={r}>
                      {t.social.team.roles[r as keyof typeof t.social.team.roles] || r}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialogOpen(false)}>
              {t.social.actions.cancel}
            </Button>
            <Button
              onClick={handleSave}
              disabled={!form.userId || createMember.isPending || updateMember.isPending}
            >
              {t.social.actions.save}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
