/**
 * Record cards from a `show_records` spec. The title is looked up live (a
 * renamed ticket shows its new name; one the reader cannot see or that was
 * deleted is greyed out); the rest is what the AI saw when it answered. A
 * click opens the record in the page's object panel, beside the chat, or its
 * page when it has no panel (cmd/ctrl-click: a new tab). Not through the
 * entity sheet: its host sits in the app shell, outside the page's row, and
 * the in-flow panels it mounts there end up below the page.
 *
 * A list of only companies and people is rows, not cards, like the task list:
 * avatar and name, and in a wider chat a company's website (a person's email)
 * and a label (the AI's status for a company, a person's job title). Website,
 * email, job title and avatar come from the same live lookup as the name.
 */

import { useCallback, useRef, type MouseEvent } from 'react';
import {
  Building2,
  CheckSquare,
  FileText,
  FolderKanban,
  LifeBuoy,
  Receipt,
  Sheet,
  Target,
  User,
  UserPlus,
  type LucideIcon,
} from 'lucide-react';
import type { RecordItem, RecordsVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { recordPagePath } from '@weldsuite/app-api-client/schemas/record-links';
import { SEARCH_ENTITY_TYPES_SET } from '@weldsuite/core-api-client/schemas/search';
import { Avatar, AvatarFallback, AvatarImage } from '@weldsuite/ui/components/avatar';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { cn } from '@/lib/utils';
import { useRouter } from '@/lib/router';
import { toPublicPath } from '@/lib/workspace-url-rewrite';
import { useObjectPanel } from '@/components/object-panel/use-object-panel';
import { resolveObjectPanel } from '@/components/object-panel/object-panel-registry';
import type { ObjectType } from '@/components/object-panel/types';
import type { EntitySheetType } from '@/components/entity-sheet/types';
import { hasEntityTitleLookup, useEntityTitle, type EntityTitleStatus } from '@/app/weldchat/hooks/use-entity-title';
import { companyLogoDomain, useCompanyLogo } from '@/lib/crm/company-logo';
import { useChatVisualActions } from './visual-actions-context';

const ICONS: Partial<Record<RecordItem['entityType'], LucideIcon>> = {
  contact: User,
  customer: Building2,
  lead: UserPlus,
  opportunity: Target,
  ticket: LifeBuoy,
  task: CheckSquare,
  project: FolderKanban,
  invoice: FileText,
  bill: Receipt,
  sheet: Sheet,
};

export interface RecordCardLabels {
  open: (name: string) => string;
  noAccess: (name: string) => string;
  deleted: (name: string) => string;
}

/** The entity types' names for the same records as object panels. */
const PANEL_TYPE: Partial<Record<RecordItem['entityType'], ObjectType>> = {
  contact: 'person',
  customer: 'company',
};

/** The title lookup's name for a record type, or null for a type it does not know. */
function titleTypeOf(type: string): EntitySheetType | null {
  return SEARCH_ENTITY_TYPES_SET.has(type) ? (type as EntitySheetType) : null;
}

/** The object panel that shows this record type, or null when it has none. */
function panelTypeOf(type: RecordItem['entityType']): ObjectType | null {
  const candidate = PANEL_TYPE[type] ?? (type as ObjectType);
  return resolveObjectPanel(candidate) ? candidate : null;
}

/**
 * Opens a record the way a card in the chat does: in the page's object panel,
 * beside the chat, like a record opened from a list; a record type without
 * one opens its page, and cmd/ctrl-click opens that page in a new tab.
 */
export function useRecordOpener(entityType: RecordItem['entityType'], id: string) {
  const router = useRouter();
  const { open: openPanel } = useObjectPanel();
  const newTab = useRef(false);
  const panelType = panelTypeOf(entityType);
  const pageHref = recordPagePath(entityType, id);

  const captureIntent = useCallback((event: MouseEvent) => {
    newTab.current = event.metaKey || event.ctrlKey || event.shiftKey || event.button === 1;
  }, []);

  const open = useCallback(
    (event: MouseEvent) => {
      event.preventDefault();
      const wantsTab = newTab.current;
      newTab.current = false;
      if (wantsTab && pageHref) {
        window.open(toPublicPath(pageHref), '_blank', 'noopener');
        return;
      }
      if (panelType) openPanel({ type: panelType, id });
      else if (pageHref) router.push(pageHref);
    },
    [panelType, pageHref, openPanel, id, router],
  );

  return { canOpen: panelType !== null || !!pageHref, captureIntent, open };
}

function RecordCard({ item, labels }: Readonly<{ item: RecordItem; labels: RecordCardLabels }>) {
  const { sampleRecords = false } = useChatVisualActions();
  const opener = useRecordOpener(item.entityType, item.id);
  const titleType = titleTypeOf(item.entityType);
  // A type the title lookup does not know is never fetched (an empty id disables it).
  const lookedUp = !sampleRecords && titleType !== null && hasEntityTitleLookup(titleType);
  const { status, title } = useEntityTitle(titleType ?? 'task', lookedUp ? item.id : '');
  const name = lookedUp && status === 'ok' && title ? title : item.label;
  const unavailable = lookedUp && (status === 'forbidden' || status === 'notfound');
  const openable = !sampleRecords && !unavailable && opener.canOpen;
  const Icon = ICONS[item.entityType] ?? FileText;

  let tooltip = labels.open(name);
  if (lookedUp && status === 'forbidden') tooltip = labels.noAccess(name);
  else if (status === 'notfound' && lookedUp) tooltip = labels.deleted(name);

  const body = (
    <>
      <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
        <Icon className="size-4" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-start justify-between gap-2">
          <span className={cn('truncate font-medium', unavailable && 'text-muted-foreground line-through')}>{name}</span>
          {item.status && (
            <SoftBadge tone="neutral" className="shrink-0 text-[11px]">
              {item.status}
            </SoftBadge>
          )}
        </span>
        {item.subtitle && <span className="block truncate text-xs text-muted-foreground">{item.subtitle}</span>}
        {item.fields && item.fields.length > 0 && (
          <span className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
            {item.fields.map((field) => (
              <span key={field.label} className="text-muted-foreground">
                {field.label} <span className="text-foreground">{field.value}</span>
              </span>
            ))}
          </span>
        )}
      </span>
    </>
  );

  const className = 'flex w-full items-start gap-2.5 rounded-lg border bg-card px-3 py-2 text-left text-sm';
  if (!openable) {
    return (
      <div className={className} title={tooltip}>
        {body}
      </div>
    );
  }
  return (
    <button
      type="button"
      title={tooltip}
      onMouseDown={opener.captureIntent}
      onAuxClick={opener.captureIntent}
      onClick={opener.open}
      className={cn(className, 'transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring')}
    >
      {body}
    </button>
  );
}

/** The record types a list is drawn as rows for: companies and people. */
const ROW_TYPES: ReadonlySet<RecordItem['entityType']> = new Set(['customer', 'contact']);

/** Whether a records visual holds only companies and people, so it is rows without a title row. */
export function isPeopleList(visual: RecordsVisual): boolean {
  return visual.items.every((item) => ROW_TYPES.has(item.entityType));
}

/** A text field of the looked-up record, or undefined when it is missing or blank. */
function textField(record: Readonly<Record<string, unknown>> | null | undefined, field: string): string | undefined {
  const value = record?.[field];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** A website as a row shows it: `acme.nl`, without the scheme, `www.` or a trailing slash. */
export function bareWebsite(url: string): string {
  let bare = url
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '');
  while (bare.endsWith('/')) bare = bare.slice(0, -1);
  return bare;
}

/** Up to two initials: the capitalised words' (Lisa de Groot: LG), else the first letter. */
export function initialsOf(name: string): string {
  const capitals = name
    .split(/\s+/)
    .filter((word) => /^\p{Lu}/u.test(word))
    .map((word) => word[0]);
  const picked = capitals.length > 2 ? [capitals[0], capitals[capitals.length - 1]] : capitals;
  return picked.length > 0 ? picked.join('') : name.trim().charAt(0).toUpperCase();
}

const AVATAR_FALLBACK = 'bg-gray-200 text-[10px] font-medium text-gray-600 dark:bg-accent dark:text-muted-foreground';

function RowAvatar({ name, src }: Readonly<{ name: string; src?: string }>) {
  return (
    <Avatar className="size-6">
      {src && <AvatarImage src={src} alt="" />}
      <AvatarFallback className={AVATAR_FALLBACK}>{initialsOf(name)}</AvatarFallback>
    </Avatar>
  );
}

/** A company without an image of its own: the logo found on its website, as the Companies grid shows it. */
function CompanyLogoAvatar({ name, website, email }: Readonly<{ name: string; website?: string; email?: string }>) {
  const logo = useCompanyLogo(companyLogoDomain({ website, email }));
  return <RowAvatar name={name} src={logo} />;
}

/** What a row's name says on hover: open it, or why it can't be opened. */
function rowTooltip(labels: RecordCardLabels, name: string, status: EntityTitleStatus | null): string {
  if (status === 'forbidden') return labels.noAccess(name);
  if (status === 'notfound') return labels.deleted(name);
  return labels.open(name);
}

/** The record as it stands now: its live title and fields once the lookup answers, the AI's until then. */
function useLiveRecord(item: RecordItem) {
  const { sampleRecords = false } = useChatVisualActions();
  const opener = useRecordOpener(item.entityType, item.id);
  const titleType = titleTypeOf(item.entityType);
  const lookedUp = !sampleRecords && titleType !== null && hasEntityTitleLookup(titleType);
  const { status, title, record } = useEntityTitle(titleType ?? 'task', lookedUp ? item.id : '');
  const found = lookedUp && status === 'ok';
  const unavailable = lookedUp && (status === 'forbidden' || status === 'notfound');
  return {
    opener,
    name: found && title ? title : item.label,
    live: found ? record : null,
    status: lookedUp ? status : null,
    unavailable,
    openable: !sampleRecords && !unavailable && opener.canOpen,
  };
}

/** A company's website and the AI's status; a person's email and job title. */
function rowColumns(item: RecordItem, live: Readonly<Record<string, unknown>> | null | undefined) {
  const company = item.entityType === 'customer';
  const website = company ? textField(live, 'website') : undefined;
  const email = textField(live, 'email');
  // The AI's one line stands in until the lookup answers (and in the gallery, which looks nothing up).
  const detail = (company ? website && bareWebsite(website) : email) || item.subtitle;
  const label = company ? item.status : textField(live, 'title') || item.status;
  return { company, website, email, avatarUrl: textField(live, 'avatarUrl'), detail, label };
}

function RecordRow({ item, labels }: Readonly<{ item: RecordItem; labels: RecordCardLabels }>) {
  const { opener, name, live, status, unavailable, openable } = useLiveRecord(item);
  const { company, website, email, avatarUrl, detail, label } = rowColumns(item, live);
  const tooltip = rowTooltip(labels, name, status);

  const nameClass = cn('min-w-0 flex-1 truncate text-left font-medium', unavailable && 'text-muted-foreground line-through');

  return (
    <li className={cn('relative flex items-center gap-3 border-t px-3 py-3 text-sm first:border-t-0', openable && 'hover:bg-muted/50')}>
      {company && live && !avatarUrl ? (
        <CompanyLogoAvatar name={name} website={website} email={email} />
      ) : (
        <RowAvatar name={name} src={avatarUrl} />
      )}
      {openable ? (
        <button
          type="button"
          title={tooltip}
          onMouseDown={opener.captureIntent}
          onAuxClick={opener.captureIntent}
          onClick={opener.open}
          // The whole row opens the record: the button's ::after covers it.
          className={cn(
            nameClass,
            'after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring',
          )}
        >
          {name}
        </button>
      ) : (
        <span className={nameClass} title={tooltip}>
          {name}
        </span>
      )}
      {/* Website and label are columns of a fixed width, so they line up; not in a narrow chat. */}
      <span className="hidden w-[160px] shrink-0 truncate text-muted-foreground @[30rem]:block">{detail}</span>
      <span className="hidden w-[128px] shrink-0 @[30rem]:flex">
        {label && (
          <span className="max-w-full truncate whitespace-nowrap rounded bg-gray-100 px-2 py-0.5 text-[12px] font-medium text-gray-600 dark:bg-secondary dark:text-muted-foreground">
            {label}
          </span>
        )}
      </span>
    </li>
  );
}

export function VisualRecords({ visual, labels }: Readonly<{ visual: RecordsVisual; labels: RecordCardLabels }>) {
  if (isPeopleList(visual)) {
    return (
      <div className="@container">
        <ul>
          {visual.items.map((item) => (
            <RecordRow key={`${item.entityType}:${item.id}`} item={item} labels={labels} />
          ))}
        </ul>
      </div>
    );
  }
  return (
    <div className="@container">
      <ul className="grid grid-cols-1 gap-2 @[36rem]:grid-cols-2">
        {visual.items.map((item) => (
          <li key={`${item.entityType}:${item.id}`}>
            <RecordCard item={item} labels={labels} />
          </li>
        ))}
      </ul>
    </div>
  );
}
