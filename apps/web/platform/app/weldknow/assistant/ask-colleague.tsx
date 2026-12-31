/**
 * Giving a question to a colleague: the question waits on their Today and, where
 * WeldChat is there, they get it as a message from the person who asks.
 */
import { useState } from 'react';
import { UserRound } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@weldsuite/ui/components/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@weldsuite/ui/components/command';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { fill } from '@/components/weldagent/visuals/fill';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { useUser } from '@/lib/auth';
import { isModuleOffered } from '@/lib/edition';
import { useI18n } from '@/lib/i18n/provider';
import { useColleagues } from './format';

/** Under a chat message: the question it carries (`MessageKnowQuestion`). */
export interface KnowQuestionMetadata {
  knowQuestion: string;
}

/**
 * Sends the question as a direct message. The question is already with them, so
 * a chat that cannot be reached changes nothing.
 */
export function useMessageColleague() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  const { t } = useI18n();
  return async (to: string, questionId: string, question: string) => {
    if (!isModuleOffered('chat')) return;
    try {
      const client = await getClient();
      const dm = await client.get<{ data: { id: string } }>(`/chat-dm/${encodeURIComponent(to)}`);
      const metadata: KnowQuestionMetadata = { knowQuestion: questionId };
      await client.post(`/channels/${dm.data.id}/messages`, {
        content: fill(t.weldknowAssistant.chat.message, { question }),
        metadata,
      });
      void qc.invalidateQueries({ queryKey: ['weldchat'] });
    } catch {
      // It waits for them in WeldKnow all the same.
    }
  };
}

/** A button that opens the list of colleagues. */
export function PickColleague({
  label,
  disabled,
  onPick,
  variant = 'outline',
}: Readonly<{ label: string; disabled?: boolean; onPick: (userId: string) => void; variant?: 'outline' | 'ghost' }>) {
  const { t } = useI18n();
  const copy = t.weldknowAssistant.answer;
  const { members } = useColleagues();
  const { user } = useUser();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant={variant} disabled={disabled} className="h-9 rounded-[10px]">
          <UserRound aria-hidden="true" />
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        <Command>
          <CommandInput placeholder={copy.askSearch} />
          <CommandList>
            <CommandEmpty>{copy.askNobody}</CommandEmpty>
            <CommandGroup heading={copy.askTitle}>
              {members
                .filter((member) => member.userId !== user?.id)
                .map((member) => (
                  <CommandItem
                    key={member.userId}
                    value={`${member.name} ${member.userId}`}
                    onSelect={() => {
                      setOpen(false);
                      onPick(member.userId);
                    }}
                  >
                    {member.name}
                  </CommandItem>
                ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
