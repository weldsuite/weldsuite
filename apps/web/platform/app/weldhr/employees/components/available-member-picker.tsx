/** Pick a workspace member who is not an employee yet, searched on the server. */

import { useState } from 'react';
import { Autocomplete, type AutocompleteOption } from '@weldsuite/ui/components/autocomplete';
import { useTranslations } from '@weldsuite/i18n/client';
import type { HrAvailableMember } from '@weldsuite/app-api-client/domains/weldhr';
import { useDebounce } from '@/hooks/use-debounce';
import { useHrAvailableMembers } from '@/hooks/queries/use-weldhr-queries';

/** What one request can return. */
export const AVAILABLE_MEMBERS_PAGE = 200;

export function memberName(member: HrAvailableMember): string {
  return member.name || member.email || member.userId;
}

export function AvailableMemberPicker({
  id,
  value,
  onChange,
  placeholder,
  disabled,
}: Readonly<{
  id: string;
  value: HrAvailableMember | null;
  onChange: (member: HrAvailableMember | null) => void;
  placeholder: string;
  disabled?: boolean;
}>) {
  const t = useTranslations();
  const [text, setText] = useState('');
  const search = useDebounce(text.trim(), 300);
  const { data, isFetching } = useHrAvailableMembers({ limit: AVAILABLE_MEMBERS_PAGE, ...(search ? { search } : {}) });
  const members = data ?? [];

  const toOption = (member: HrAvailableMember): AutocompleteOption => ({
    value: member.userId,
    label: member.name && member.email ? `${member.name} · ${member.email}` : memberName(member),
    description: member.memberType === 'EMPLOYEE' ? t('weldhr.employees.create.employeeMemberTag') : undefined,
  });

  return (
    <Autocomplete
      id={id}
      className="font-normal"
      value={value?.userId ?? ''}
      options={members.map(toOption)}
      selectedOption={value ? toOption(value) : undefined}
      onValueChange={(userId) => onChange(members.find((member) => member.userId === userId) ?? null)}
      onSearchChange={setText}
      searching={isFetching || text.trim() !== search}
      emptyOption={{ label: placeholder }}
      disabled={disabled}
    />
  );
}
