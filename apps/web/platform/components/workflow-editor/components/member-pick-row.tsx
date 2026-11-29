import { Check } from 'lucide-react';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { MemberAvatar } from '@/components/member-avatar';

export interface PickableMember {
  id: string;
  name: string;
  email: string;
  avatar?: string;
}

/** A workspace member in a multi-select picker: checkbox, avatar, name and email, and a check when picked. */
export function MemberPickRow({ member, isSelected }: Readonly<{ member: PickableMember; isSelected: boolean }>) {
  return (
    <div className="flex items-center gap-3 w-full">
      <Checkbox checked={isSelected} />
      <MemberAvatar
        userId={member.id}
        name={member.name}
        email={member.email}
        picture={member.avatar}
        className="h-6 w-6"
        fallbackClassName="text-xs"
      />
      <div className="flex flex-col flex-1 min-w-0">
        <span className="text-sm font-medium truncate">{member.name}</span>
        <span className="text-xs text-muted-foreground truncate">{member.email}</span>
      </div>
      {isSelected && <Check className="h-4 w-4 text-primary" data-testid="member-picked" />}
    </div>
  );
}
