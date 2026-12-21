import { useState, type ReactNode } from 'react';
import { getTranslations } from '@/lib/i18n';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@weldsuite/ui/components/command';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import type { DeskConversation } from '@/hooks/queries/use-desk-queries';
import { useDeskConversationSearch } from '@/hooks/queries/use-desk-link-queries';

/** "#12 Checkout fails · Mo" for a conversation in a list. */
export function ticketLabel(conversation: Pick<DeskConversation, 'conversationNumber' | 'title'>): string {
  const t = getTranslations('helpdesk').ticketLinks;
  return `#${conversation.conversationNumber} ${conversation.title || t.untitled}`;
}

export function customerLabel(conversation: Pick<DeskConversation, 'name' | 'email'>): string {
  return conversation.name || conversation.email || getTranslations('helpdesk').ticketLinks.noCustomer;
}

/**
 * Pick another conversation (to link to, or merge into) from the inbox
 * search. `exclude` leaves out the ones that make no sense to pick.
 */
export function TicketPickerDialog({
  open,
  onOpenChange,
  title,
  description,
  exclude,
  disabled,
  notice,
  onPick,
}: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  exclude: string[];
  disabled?: boolean;
  /** Shown above the list (a refusal from the last pick). */
  notice?: ReactNode;
  onPick: (conversation: DeskConversation) => void;
}>) {
  const t = getTranslations('helpdesk').ticketLinks;
  const [query, setQuery] = useState('');
  const { data, isFetching } = useDeskConversationSearch(query, open);
  const results = (data ?? []).filter((conversation) => !exclude.includes(conversation.id));

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) setQuery('');
      }}
    >
      <DialogContent
        className="sm:max-w-lg"
        data-testid="desk-ticket-picker"
        // Without a description there is nothing to point at (Radix warns otherwise).
        {...(description ? {} : { 'aria-describedby': undefined })}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {notice}
        <Command shouldFilter={false} className="rounded-lg border">
          <CommandInput placeholder={t.searchPlaceholder} value={query} onValueChange={setQuery} maxLength={200} />
          <CommandList className="max-h-80">
            {isFetching && results.length === 0 ? (
              <InlineSpinner label={t.searching} className="py-6" />
            ) : (
              <CommandEmpty>{t.noResults}</CommandEmpty>
            )}
            {results.length > 0 && (
              <CommandGroup heading={query.trim() ? t.searchResults : t.recentTickets}>
                {results.map((conversation) => (
                  <CommandItem
                    key={conversation.id}
                    value={conversation.id}
                    disabled={disabled}
                    onSelect={() => onPick(conversation)}
                    className="gap-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{ticketLabel(conversation)}</div>
                      <div className="truncate text-xs text-muted-foreground">{customerLabel(conversation)}</div>
                    </div>
                    <SoftBadge tone={conversation.state === 'open' ? 'success' : 'neutral'} className="shrink-0">
                      {conversation.state === 'open' ? t.stateOpen : t.stateClosed}
                    </SoftBadge>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
