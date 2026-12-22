import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { MemberSelect } from '@/components/team/member-select';
import { getTranslations } from '@/lib/i18n';
import { useAssignWeldstashPickList } from '@/hooks/queries/use-weldstash-queries';
import { memberDisplayName, useTeamDirectory } from '@/hooks/queries/use-team-directory-queries';

/** Pick who picks a list; "Assign" saves it (no member unassigns). */
export function PickListAssign({ pickListId, assignedTo }: Readonly<{ pickListId: string; assignedTo: string }>) {
  const t = getTranslations('common').weldstash.pickLists;
  const tp = getTranslations('weldobjects').pickListPanel;
  const assign = useAssignWeldstashPickList();
  const members = useTeamDirectory();
  const [chosen, setChosen] = useState<string>();
  const value = chosen ?? assignedTo;

  return (
    <div className="flex gap-2">
      <MemberSelect value={value} onChange={setChosen} placeholder={t.unassigned} />
      <Button
        type="button"
        size="sm"
        disabled={assign.isPending || value === assignedTo}
        onClick={() =>
          assign.mutate(
            {
              id: pickListId,
              assignedTo: value || null,
              assignedToName: memberDisplayName(members.data?.data, value) ?? null,
            },
            {
              onSuccess: () => toast.success(t.toastAssigned),
              onError: (err) => toast.error((err as Error).message),
            },
          )
        }
      >
        {tp.assign}
      </Button>
    </div>
  );
}
