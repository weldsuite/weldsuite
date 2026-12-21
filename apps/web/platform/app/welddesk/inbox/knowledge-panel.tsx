import { useEffect, useId, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { BookOpen, SquareArrowOutUpRight } from 'lucide-react';
import type { DeskArticleSuggestion } from '@weldsuite/app-api-client/schemas/desk-knowledge';
import { Button } from '@weldsuite/ui/components/button';
import { composerIconButtonClass } from '@weldsuite/ui/components/composer';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@weldsuite/ui/components/command';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { SoftBadge, type SoftTone } from '@weldsuite/ui/components/soft-badge';
import { formatShortcut } from '@weldsuite/ui/lib/shortcut';
import { useDebounce } from '@/hooks/use-debounce';
import { useDeskArticleSuggestions } from '@/hooks/queries/use-desk-knowledge-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Link, useRouter } from '@/lib/router';

const VISIBILITY_TONE: Record<string, SoftTone> = {
  public: 'success',
  logged_in: 'neutral',
  groups: 'warning',
};

interface KnowledgeButtonProps {
  conversationId: string;
  /** Appends text (an article's link) to the reply box. */
  onInsert: (text: string) => void;
}

const internalArticlePath = (id: string) => `/welddesk/help-center/articles/${id}`;

/**
 * The composer's Knowledge button: articles suggested for the conversation
 * (from the customer's latest messages) or found by a search. A menu like the
 * saved replies: arrow keys move through the articles, a click or Enter puts
 * the article's public link in the reply, and the icon on the highlighted row
 * (or ⌘/Ctrl+Enter, which the search field describes to screen readers) opens
 * the article. Without a public help center there is
 * no link to share, so choosing an article opens it instead.
 */
export function KnowledgeButton({ conversationId, onInsert }: Readonly<KnowledgeButtonProps>) {
  const { t } = useI18n();
  const k = t.helpdesk.knowledgeInbox;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [activeId, setActiveId] = useState('');
  const keysHintId = useId();
  const debounced = useDebounce(search, 250);
  const suggestions = useDeskArticleSuggestions(conversationId, debounced, open);

  // Every opening starts fresh: no search, the first article highlighted.
  const openChange = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setSearch('');
      setActiveId('');
    }
  };

  useEffect(() => {
    setOpen(false);
    setSearch('');
    setActiveId('');
  }, [conversationId]);

  const data = suggestions.data;
  const articles = data?.articles ?? [];

  // Each new list (an opening, a search) starts on its first article.
  useEffect(() => {
    setActiveId(suggestions.data?.articles?.[0]?.id ?? '');
  }, [suggestions.data, open]);
  const searching = debounced.trim().length > 0;
  const canLink = !!data?.helpCenterUrl;

  const openArticle = (article: DeskArticleSuggestion) => {
    openChange(false);
    if (article.url) window.open(article.url, '_blank', 'noopener,noreferrer');
    else router.push(internalArticlePath(article.id));
  };

  const choose = (article: DeskArticleSuggestion) => {
    if (!article.url) {
      openArticle(article);
      return;
    }
    onInsert(`${article.title}: ${article.url}`);
    openChange(false);
  };

  let results: ReactNode;
  if (suggestions.isLoading) {
    results = <InlineSpinner label={k.loading} className="py-6" />;
  } else if (suggestions.isError) {
    results = <p className="px-3 py-6 text-center text-sm text-muted-foreground">{k.loadError}</p>;
  } else {
    results = (
      <>
        <CommandEmpty>{searching ? k.empty : k.noSuggestions}</CommandEmpty>
        {articles.length > 0 && (
          <CommandGroup heading={searching ? k.results : k.suggested}>
            {articles.map((article) => (
              <CommandItem
                key={article.id}
                value={article.id}
                onSelect={() => choose(article)}
                className="group items-start gap-2 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-medium">{article.title}</span>
                    <SoftBadge tone={VISIBILITY_TONE[article.visibility] ?? 'neutral'} className="flex-shrink-0 text-[10px]">
                      {k.visibility[article.visibility as keyof typeof k.visibility] ?? article.visibility}
                    </SoftBadge>
                    {article.locale && (
                      <span className="flex-shrink-0 font-mono text-[10px] uppercase text-muted-foreground">{article.locale}</span>
                    )}
                  </div>
                  {article.excerpt && (
                    <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{article.excerpt}</p>
                  )}
                </div>
                {/* Mouse only: the keyboard has ⌘/Ctrl+Enter (described on the search
                    field), and a link inside a menu option would be a second stop for
                    screen readers. */}
                <ArticleOpenIcon article={article} label={k.openArticle} onOpen={() => openChange(false)} />
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </>
    );
  }

  return (
    <Popover open={open} onOpenChange={openChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={composerIconButtonClass}
          title={k.button}
          aria-label={k.button}
          data-testid="desk-inbox-composer-knowledge"
        >
          <BookOpen className="h-[18px] w-[18px]" />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-[min(420px,calc(100vw-32px))] p-0">
        <Command
          shouldFilter={false}
          value={activeId}
          onValueChange={setActiveId}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey)) return;
            const article = articles.find((a) => a.id === activeId);
            if (!article) return;
            e.preventDefault();
            openArticle(article);
          }}
        >
          <CommandInput
            value={search}
            onValueChange={setSearch}
            placeholder={k.searchPlaceholder}
            aria-describedby={canLink ? keysHintId : undefined}
            autoFocus
          />
          {canLink && (
            <p id={keysHintId} className="sr-only">
              {`${formatShortcut(['Enter'])}: ${k.insertLink}. ${formatShortcut(['mod', 'Enter'])}: ${k.openArticle}.`}
            </p>
          )}
          <CommandList className="max-h-80" data-testid="desk-knowledge-results">
            {results}
          </CommandList>
          {data && !canLink && (
            <div className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
              {k.noHelpCenter}{' '}
              <Link href="/settings/apps/welddesk/help-center" className="text-primary underline-offset-2 hover:underline">
                {k.setUpHelpCenter}
              </Link>
            </div>
          )}
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** The highlighted row's "open article" icon: the help-center page, or the article in WeldDesk. */
function ArticleOpenIcon({
  article,
  label,
  onOpen,
}: Readonly<{ article: DeskArticleSuggestion; label: string; onOpen: () => void }>) {
  const className =
    // A shade darker than the highlighted row on hover, not a white patch on it.
    'flex size-7 flex-shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-[opacity,background-color,color] hover:bg-foreground/10 hover:text-foreground group-hover:opacity-100 group-data-[selected=true]:opacity-100';
  const stop = {
    // The row inserts the link: a click on the icon opens the article and nothing else.
    onPointerDown: (e: PointerEvent) => e.stopPropagation(),
    onClick: (e: MouseEvent) => {
      e.stopPropagation();
      onOpen();
    },
  };
  return article.url ? (
    <a href={article.url} target="_blank" rel="noopener noreferrer" title={label} aria-hidden tabIndex={-1} className={className} {...stop}>
      <SquareArrowOutUpRight className="size-3.5" />
    </a>
  ) : (
    <Link href={internalArticlePath(article.id)} title={label} aria-hidden tabIndex={-1} className={className} {...stop}>
      <SquareArrowOutUpRight className="size-3.5" />
    </Link>
  );
}
