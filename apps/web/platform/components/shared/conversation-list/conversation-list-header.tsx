import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import { useTranslations } from '@weldsuite/i18n/client';
import { Button } from '@weldsuite/ui/components/button';
import { cn } from '@/lib/utils';

interface ConversationListHeaderProps {
  /** Left: the list's Filter button (and anything beside it). */
  filterContent?: ReactNode;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  searchPlaceholder?: string;
  /** Right: the list's main action, usually a `ConversationListActionButton`. */
  action?: ReactNode;
}

/**
 * The top row of a list beside a detail pane (WeldMail's messages, WeldDesk's
 * conversations, WeldChat's chats): Filter on the left, a search button that
 * opens into a field, and the main action on the right.
 */
export function ConversationListHeader({
  filterContent,
  searchQuery,
  onSearchChange,
  searchPlaceholder,
  action,
}: Readonly<ConversationListHeaderProps>) {
  const t = useTranslations();
  const [searchOpened, setSearchOpen] = useState(false);
  // A search that is already there when the list is drawn shows, without taking the caret.
  const searchOpen = searchOpened || searchQuery !== '';
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (searchOpened) searchInputRef.current?.focus();
  }, [searchOpened]);

  return (
    <div className="flex items-center justify-between gap-2 px-4 h-[53px] border-b border-border flex-shrink-0">
      <div className="flex items-center gap-2">{filterContent}</div>

      <div className="flex-1 flex items-center justify-end gap-2">
        <div
          className="flex items-center overflow-hidden transition-[width] duration-200 ease-out"
          style={{ width: searchOpen ? 'calc(100% - 96px)' : '32px' }}
        >
          {searchOpen ? (
            <div className="relative w-full">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <input
                ref={searchInputRef}
                type="text"
                placeholder={searchPlaceholder ?? t('sweep.shared.searchPlaceholder')}
                aria-label={t('common.actions.search')}
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                onBlur={() => !searchQuery && setSearchOpen(false)}
                className="h-8 w-full pl-8 pr-3 text-sm border border-border rounded-md bg-background focus:outline-none"
              />
            </div>
          ) : (
            <Button
              variant="outline"
              size="sm"
              className="h-8 w-8 p-0 flex-shrink-0 shadow-none"
              onClick={() => setSearchOpen(true)}
              aria-label={t('common.actions.search')}
            >
              <Search className="h-4 w-4" />
            </Button>
          )}
        </div>

        {action}
      </div>
    </div>
  );
}

/** The main action of `ConversationListHeader` ("Compose", "New"). */
export function ConversationListActionButton({ className, ...props }: ComponentProps<typeof Button>) {
  return (
    <Button
      size="sm"
      className={cn('h-8 bg-primary text-primary-foreground hover:bg-primary/90 flex-shrink-0', className)}
      {...props}
    />
  );
}
