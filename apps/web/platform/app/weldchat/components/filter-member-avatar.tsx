import { MemberAvatar } from '@/components/member-avatar';
import type { FilterMember } from '../lib/filter-members';

/**
 * A person in the chat's "From" filter: `chip` in the picked-people field,
 * `option` in the list to pick from.
 */
export function FilterMemberAvatar({
  name,
  member,
  variant,
}: Readonly<{ name: string; member: FilterMember | undefined; variant: 'chip' | 'option' }>) {
  const chip = variant === 'chip';
  return (
    <MemberAvatar
      userId={member?.userId}
      name={name}
      picture={member?.avatar}
      className={chip ? 'h-[18px] w-[18px]' : 'h-5 w-5'}
      fallbackClassName={
        chip ? 'text-[9px] font-medium bg-gray-200 dark:bg-accent text-gray-600 dark:text-muted-foreground' : 'text-[9px]'
      }
    />
  );
}
