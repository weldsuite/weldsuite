import {
  createContext,
  forwardRef,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import Highlighter from 'react-highlight-words'
import { useLocation, useNavigate } from '@tanstack/react-router'
import {
  type AutocompleteApi,
  type AutocompleteCollection,
  type AutocompleteState,
  createAutocomplete,
} from '@algolia/autocomplete-core'
import { Dialog, DialogBackdrop, DialogPanel } from '@headlessui/react'
import clsx from 'clsx'

import {
  ArrowDownIcon,
  ArrowUpIcon,
  EnterKeyIcon,
  PageIcon,
  SearchIcon,
} from '@/components/icons'
import { locate } from '@/lib/navigation'
import { pages } from 'virtual:docs-pages'
import { type Result } from 'virtual:docs-search'

type EmptyObject = Record<string, never>

type Autocomplete = AutocompleteApi<
  Result,
  React.SyntheticEvent,
  React.MouseEvent,
  React.KeyboardEvent
>

/** What the dialog lists before anything is typed: the guides read most. */
const SUGGESTIONS: Array<Result> = [
  '/getting-started/workspace-layout',
  '/getting-started/install-apps',
  '/settings/team-and-permissions',
  '/weldmail/connect-account',
  '/weldcrm/manage-contacts',
  '/weldbooks/invoices',
  '/welddesk/handle-tickets',
  '/weldflow/my-tasks',
  '/weldhost/manage-dns-records',
  '/settings/billing-and-credits',
].flatMap((url) => {
  const page = pages[url]
  return page?.title ? [{ url, title: page.title, snippet: page.description }] : []
})

function useAutocomplete({
  close,
}: {
  close: (autocomplete: Autocomplete) => void
}) {
  const id = useId()
  const navigateTo = useNavigate()
  const [autocompleteState, setAutocompleteState] = useState<
    AutocompleteState<Result> | EmptyObject
  >({})

  function navigate({ itemUrl }: { itemUrl?: string }) {
    if (!itemUrl) {
      return
    }

    void navigateTo({ href: itemUrl })

    if (
      itemUrl ===
      window.location.pathname + window.location.search + window.location.hash
    ) {
      close(autocomplete)
    }
  }

  const [autocomplete] = useState<Autocomplete>(() =>
    createAutocomplete<
      Result,
      React.SyntheticEvent,
      React.MouseEvent,
      React.KeyboardEvent
    >({
      id,
      placeholder: 'Search help...',
      defaultActiveItemId: 0,
      openOnFocus: true,
      onStateChange({ state }) {
        setAutocompleteState(state)
      },
      // Open with the suggestions, and with "No results" when nothing matches.
      shouldPanelOpen() {
        return true
      },
      navigator: {
        navigate,
      },
      getSources({ query }) {
        const source = {
          sourceId: 'documentation',
          getItemUrl({ item }: { item: Result }) {
            return item.url
          },
          onSelect: navigate,
        }
        if (query === '') {
          return [{ ...source, getItems: () => SUGGESTIONS }]
        }
        return import('virtual:docs-search').then(({ search }) => [
          { ...source, getItems: () => search(query, { limit: 8 }) },
        ])
      },
    }),
  )

  return { autocomplete, autocompleteState }
}

function HighlightQuery({ text, query }: Readonly<{ text: string; query: string }>) {
  return (
    <Highlighter
      highlightClassName="bg-transparent font-semibold text-primary-foreground"
      searchWords={query ? [query] : []}
      autoEscape={true}
      textToHighlight={text}
    />
  )
}

function SearchResult({
  result,
  autocomplete,
  collection,
  query,
}: Readonly<{
  result: Result
  autocomplete: Autocomplete
  collection: AutocompleteCollection<Result>
  query: string
}>) {
  const id = useId()

  // Where the result is: its group, its section, and the page of a heading.
  const location = locate(result.url.split('#')[0] ?? result.url)
  const hierarchy = [
    { key: 'group', text: location?.group.title },
    { key: 'section', text: location?.section.title },
    { key: 'page', text: result.pageTitle },
  ].filter((x): x is { key: string; text: string } => typeof x.text === 'string')

  return (
    <li
      className="group relative cursor-pointer overflow-hidden rounded-[18px]"
      aria-labelledby={`${id}-title ${id}-hierarchy`}
      {...autocomplete.getItemProps({
        item: result,
        source: collection.source,
      })}
    >
      <div className="pointer-events-none absolute inset-0 rounded-[inherit] bg-surface-subtle opacity-0 transition-opacity duration-150 ease-in-out group-aria-selected:opacity-80 group-aria-selected:duration-0 group-active:opacity-100 group-active:duration-0" />
      <div className="relative flex w-full items-start gap-x-3.5 overflow-hidden p-3 pb-2.5">
        <div className="relative flex size-9.25 shrink-0 items-center justify-center overflow-hidden rounded-[10px] bg-secondary-background text-black-600">
          <PageIcon className="size-3.5" />
          <div className="absolute inset-0 rounded-[inherit] shadow-[inset_0_0_0_1px] shadow-black-100/10" />
        </div>
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div
            id={`${id}-title`}
            className="min-w-0 truncate text-sm text-primary-foreground"
          >
            <HighlightQuery text={result.title} query={query} />
          </div>
          {result.snippet && (
            <div className="mt-0.5 line-clamp-2 text-xs text-tertiary-foreground lg:line-clamp-none lg:truncate">
              {result.snippet}
            </div>
          )}
          {hierarchy.length > 0 && (
            <div
              id={`${id}-hierarchy`}
              className="mt-0.5 flex flex-wrap items-center gap-x-0.75 text-[10px] leading-[22px]"
            >
              {hierarchy.map((item, itemIndex) => (
                <Fragment key={item.key}>
                  {itemIndex > 0 && (
                    <span aria-hidden="true" className="text-[11px] text-disabled-foreground">
                      /
                    </span>
                  )}
                  <span className="text-black-800">{item.text}</span>
                </Fragment>
              ))}
            </div>
          )}
        </div>
      </div>
    </li>
  )
}

function SearchResults({
  autocomplete,
  query,
  collection,
}: Readonly<{
  autocomplete: Autocomplete
  query: string
  collection: AutocompleteCollection<Result>
}>) {
  if (collection.items.length === 0) {
    return (
      <p className="px-4 py-10 text-center text-sm text-accent-foreground">
        No results for &ldquo;<span className="wrap-break-word text-primary-foreground">
          {query}
        </span>&rdquo;
      </p>
    )
  }

  return (
    <ul className="flex flex-col gap-1 px-2" {...autocomplete.getListProps()}>
      {collection.items.map((result) => (
        <SearchResult
          key={result.url}
          result={result}
          autocomplete={autocomplete}
          collection={collection}
          query={query}
        />
      ))}
    </ul>
  )
}

const SearchInput = forwardRef<
  HTMLInputElement,
  {
    autocomplete: Autocomplete
    autocompleteState: AutocompleteState<Result> | EmptyObject
    onClose: () => void
  }
>(function SearchInput({ autocomplete, autocompleteState, onClose }, inputRef) {
  const inputProps = autocomplete.getInputProps({ inputElement: null })
  const hasQuery = Boolean(autocompleteState.query)

  return (
    <div className="flex items-center rounded-t-xl bg-primary-background py-3 pt-3.5 pr-2.5 pl-4">
      <div className="flex flex-1 items-center self-stretch text-base text-accent-foreground sm:text-sm">
        <input
          ref={inputRef}
          data-autofocus
          className="flex-1 self-stretch border-none bg-transparent p-0 text-base text-primary-foreground outline-hidden placeholder:text-accent-foreground sm:text-sm [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden [&::-webkit-search-results-button]:hidden [&::-webkit-search-results-decoration]:hidden"
          {...inputProps}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && autocompleteState.query === '') {
              // In Safari, closing the dialog with the escape key can sometimes cause the scroll position to jump to the
              // bottom of the page. This is a workaround for that until we can figure out a proper fix in Headless UI.
              if (document.activeElement instanceof HTMLElement) {
                document.activeElement.blur()
              }

              onClose()
            } else {
              inputProps.onKeyDown(event)
            }
          }}
        />
      </div>
      <button
        type="button"
        tabIndex={hasQuery ? 0 : -1}
        onClick={() => {
          autocomplete.setQuery('')
          void autocomplete.refresh()
        }}
        className={clsx(
          'cursor-pointer rounded-xs px-2 py-0.5 text-xs text-accent-foreground transition-opacity duration-150 ease-in-out hover:text-secondary-foreground',
          hasQuery ? 'opacity-100' : 'pointer-events-none opacity-0',
        )}
      >
        Clear
      </button>
    </div>
  )
})

function Key({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <kbd className="flex size-5 items-center justify-center rounded-md border border-weak-stroke font-sans text-accent-foreground">
      {children}
    </kbd>
  )
}

function SearchFooter() {
  return (
    <div className="flex justify-between gap-x-4 rounded-b-[13px] border-t border-weak-stroke bg-secondary-background px-4 pt-[11px] pb-[10px] max-sm:hidden">
      <div className="flex gap-x-4">
        <div className="flex items-center gap-x-1.5 text-accent-foreground">
          <div className="flex gap-x-1">
            <Key>
              <ArrowUpIcon />
            </Key>
            <Key>
              <ArrowDownIcon />
            </Key>
          </div>
          <span className="text-xs">Navigate</span>
        </div>
        <div className="flex items-center gap-x-1.5 text-accent-foreground">
          <Key>
            <EnterKeyIcon />
          </Key>
          <span className="text-xs">Select</span>
        </div>
      </div>
      <div className="flex items-center gap-x-1.5 text-accent-foreground">
        <span className="text-xs">Close</span>
        <Key>
          <span className="text-[8px] leading-3">esc</span>
        </Key>
      </div>
    </div>
  )
}

function CloseOnNavigation({
  close,
  autocomplete,
}: {
  close: (autocomplete: Autocomplete) => void
  autocomplete: Autocomplete
}) {
  const href = useLocation({ select: (location) => location.pathname + location.searchStr })

  useEffect(() => {
    close(autocomplete)
  }, [href, close, autocomplete])

  return null
}

function SearchDialog({
  open,
  setOpen,
  initialQuery,
}: Readonly<{
  open: boolean
  setOpen: (open: boolean) => void
  initialQuery: string
}>) {
  const formRef = useRef<HTMLFormElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const close = useCallback(
    (autocomplete: Autocomplete) => {
      setOpen(false)
      autocomplete.setQuery('')
    },
    [setOpen],
  )

  const { autocomplete, autocompleteState } = useAutocomplete({
    close() {
      close(autocomplete)
    },
  })

  // Opening lists the suggestions, or the results of a popular search.
  useEffect(() => {
    if (!open) return
    autocomplete.setQuery(initialQuery)
    autocomplete.setIsOpen(true)
    void autocomplete.refresh()
  }, [open, initialQuery, autocomplete])

  return (
    <>
      <CloseOnNavigation close={close} autocomplete={autocomplete} />
      <Dialog open={open} onClose={() => close(autocomplete)} className="fixed inset-0 z-100">
        <DialogBackdrop
          transition
          className="fixed inset-0 bg-black-700/40 backdrop-blur-xs transition-opacity duration-200 ease-out data-closed:opacity-0 motion-reduce:transition-none"
        />

        <div className="fixed inset-0 flex items-start justify-center overflow-y-auto px-4 pt-4 sm:pt-[20dvh]">
          <DialogPanel
            transition
            className="h-fit w-full max-w-150 rounded-2xl bg-white-100/60 p-0.75 backdrop-blur-xs transition duration-200 ease-out data-closed:scale-[0.97] data-closed:opacity-0 motion-reduce:transition-none"
          >
            <div className="overflow-hidden rounded-[13px] border border-subtle-stroke bg-primary-background shadow-floating">
              <div {...autocomplete.getRootProps({})}>
                <form
                  ref={formRef}
                  className="flex h-[62dvh] max-h-144 min-h-64 flex-col"
                  {...autocomplete.getFormProps({
                    inputElement: inputRef.current,
                  })}
                >
                  <SearchInput
                    ref={inputRef}
                    autocomplete={autocomplete}
                    autocompleteState={autocompleteState}
                    onClose={() => setOpen(false)}
                  />
                  <div className="h-px w-full shrink-0 bg-weak-stroke" />
                  <div
                    ref={panelRef}
                    className="flex-1 scroll-py-2 overflow-auto py-2"
                    {...autocomplete.getPanelProps({})}
                  >
                    {autocompleteState.isOpen && autocompleteState.collections[0] && (
                      <SearchResults
                        autocomplete={autocomplete}
                        query={autocompleteState.query}
                        collection={autocompleteState.collections[0]}
                      />
                    )}
                  </div>
                  <SearchFooter />
                </form>
              </div>
            </div>
          </DialogPanel>
        </div>
      </Dialog>
    </>
  )
}

type SearchContextValue = { openSearch: (query?: string) => void }

const SearchContext = createContext<SearchContextValue | null>(null)

function useSearch(): SearchContextValue {
  const value = useContext(SearchContext)
  if (!value) {
    throw new Error('Search needs a SearchProvider')
  }
  return value
}

/** The one search dialog of the page, and ⌘K (Ctrl K) to open it. */
export function SearchProvider({ children }: Readonly<{ children: React.ReactNode }>) {
  const [open, setOpen] = useState(false)
  const [initialQuery, setInitialQuery] = useState('')

  const openSearch = useCallback((query = '') => {
    setInitialQuery(query)
    setOpen(true)
  }, [])

  useEffect(() => {
    if (open) {
      return
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'k' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        openSearch()
      }
    }

    window.addEventListener('keydown', onKeyDown)

    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open, openSearch])

  const value = useMemo(() => ({ openSearch }), [openSearch])

  return (
    <SearchContext value={value}>
      {children}
      <SearchDialog open={open} setOpen={setOpen} initialQuery={initialQuery} />
    </SearchContext>
  )
}

function useModifierKey() {
  const [modifierKey, setModifierKey] = useState<string>()
  useEffect(() => {
    setModifierKey(/(Mac|iPhone|iPod|iPad)/i.test(navigator.platform) ? '⌘' : 'Ctrl ')
  }, [])
  return modifierKey
}

/**
 * A button that opens the search: the sidebar's, the larger one on the home
 * page, or the phone header's icon.
 */
export function SearchButton({
  variant,
  className,
}: Readonly<{ variant: 'sidebar' | 'hero' | 'icon'; className?: string }>) {
  const { openSearch } = useSearch()
  const modifierKey = useModifierKey()

  if (variant === 'icon') {
    return (
      <button
        type="button"
        onClick={() => openSearch()}
        aria-label="Search docs"
        className={clsx(
          'relative inline-flex h-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border px-2.5 transition-colors duration-300 ease-in-out button-outline hover:duration-50',
          className,
        )}
      >
        <SearchIcon />
      </button>
    )
  }

  return (
    <button
      type="button"
      onClick={() => openSearch()}
      aria-label="Search docs"
      className={clsx(
        'relative inline-flex w-full cursor-pointer items-center justify-center border text-nowrap shadow-raised transition-colors duration-300 ease-in-out button-outline hover:duration-50 active:duration-50',
        variant === 'sidebar'
          ? 'h-9 gap-x-1.5 rounded-[10px] pr-3 pl-2 text-[13px] leading-none'
          : 'h-11.5 max-w-80 gap-x-2 rounded-xl pr-3.5 pl-3 text-sm',
        className,
      )}
    >
      <SearchIcon className="shrink-0 text-accent-foreground" />
      <span className="w-full truncate text-left text-accent-foreground">
        {variant === 'sidebar' ? 'Search…' : 'Search help…'}
      </span>
      {modifierKey && (
        <kbd aria-hidden="true" className="font-sans text-xs tracking-wider text-caption-foreground">
          {modifierKey.trim()}K
        </kbd>
      )}
    </button>
  )
}

/** A popular search on the home page: opens the dialog with its results. */
export function PopularSearch({ query }: Readonly<{ query: string }>) {
  const { openSearch } = useSearch()
  return (
    <button
      type="button"
      onClick={() => openSearch(query)}
      className="relative inline-flex h-7 cursor-pointer items-center justify-center gap-x-1.5 rounded-[10px] border px-2.5 text-xs text-nowrap transition-colors duration-300 ease-in-out button-outline !bg-secondary-background !text-accent-foreground hover:!bg-surface-subtle"
    >
      {query}
    </button>
  )
}
