import { toast } from 'sonner';
import { Check, UserCheck, UserMinus, UserPlus } from 'lucide-react';
import {
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { useUser } from '@/lib/auth';
import { getTranslations } from '@/lib/i18n';
import { MemberAvatar } from '@/components/member-avatar';
import { useManageDeskConversation, type DeskConversation } from '@/hooks/queries/use-desk-queries';
import { useDeskWorkspaceMembers } from '@/hooks/queries/use-desk-workspace-members';

/**
 * "Assign" in the conversation header's Actions menu: a submenu with "Assign to
 * me" first, then the team (a check at the right of the one who has it; typing
 * a name's first letters jumps to it), and "Unassign" at the bottom. The
 * trigger names who has the conversation now.
 */
export function AssignSubmenu({ conversation }: Readonly<{ conversation: DeskConversation }>) {
  const t = getTranslations('deskInbox2');
  const { user } = useUser();
  const manage = useManageDeskConversation();
  const members = useDeskWorkspaceMembers().data ?? [];
  const assignee = members.find((m) => m.userId === conversation.assigneeId);

  const assign = async (assigneeId: string | null) => {
    try {
      await manage.mutateAsync({ id: conversation.id, data: { action: 'assign', assigneeId } });
      toast.success(t.header.assignSuccess);
    } catch {
      toast.error(t.header.assignError);
    }
  };

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger data-testid="desk-inbox-assign">
        <UserPlus className="h-4 w-4" />
        <span className="flex-1">{t.header.assign}</span>
        {assignee && <span className="max-w-28 truncate text-xs text-muted-foreground">{assignee.name}</span>}
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent className="w-64 max-h-80 overflow-y-auto" sideOffset={4}>
          {user?.id && conversation.assigneeId !== user.id && (
            <DropdownMenuItem onSelect={() => void assign(user.id)} disabled={manage.isPending}>
              <UserCheck className="h-4 w-4" />
              {t.header.assignToMe}
            </DropdownMenuItem>
          )}
          {members.length === 0 && <DropdownMenuItem disabled>{t.header.assignNoMembers}</DropdownMenuItem>}
          {members.map((member) => (
            <DropdownMenuItem
              key={member.userId}
              textValue={member.name}
              onSelect={() => void assign(member.userId)}
              disabled={manage.isPending}
            >
              <MemberAvatar
                userId={member.userId}
                name={member.name}
                picture={member.picture}
                className="h-5 w-5"
                fallbackClassName="text-[10px]"
              />
              <span className="flex-1 truncate">{member.name}</span>
              {member.userId === conversation.assigneeId && <Check className="h-4 w-4 text-foreground" aria-hidden />}
            </DropdownMenuItem>
          ))}
          {conversation.assigneeId && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => void assign(null)} disabled={manage.isPending}>
                <UserMinus className="h-4 w-4" />
                {t.header.assignUnassign}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  );
}
