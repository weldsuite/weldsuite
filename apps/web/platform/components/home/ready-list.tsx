import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { AppIcon } from '@/components/app-icon';
import { fill } from '@/components/weldagent/visuals/fill';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';

/**
 * Something that is ready for the person, from any app: a result an agent
 * made, actions that wait for a yes, invoices to check. An app that has more
 * of these adds a source to `useReadyItems`.
 */
export interface ReadyItem {
  /** Unique over all sources: `agent:msg_1`. */
  key: string;
  /** App code, for the icon. */
  app: string;
  /** Drawn instead of the app's icon, in a list where every item is of one app. */
  icon?: ReactNode;
  /** The finding itself, never "a file is ready". */
  title: string;
  /** Where it comes from: "Tickets per customer Q4, from Support analyst". */
  source?: string;
  /** One sentence more; only the first item shows it. */
  detail?: string;
  /** A small picture of it; only the first item shows it. */
  picture?: ReactNode;
  /** Where the button goes; left out when it does something here (`onAction`). */
  href?: string;
  /** Pressing the button does it at once: "Still right". */
  onAction?: () => void;
  /** The button waits while `onAction` is being done. */
  busy?: boolean;
  /** The button: "Show me". */
  action: string;
  /** A second, quieter way in: "Open the page". */
  more?: { label: string; href: string };
  /** Takes it off the list. */
  onDismiss?: () => void;
}

function Dismiss({ item }: Readonly<{ item: ReadyItem }>) {
  const t = useI18n().t.weldsuiteHome.ready;
  if (!item.onDismiss) return null;
  const label = fill(t.dismiss, { title: item.title });
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-8 shrink-0 text-muted-foreground"
      onClick={item.onDismiss}
      aria-label={label}
      title={t.dismissShort}
    >
      <X className="size-4" />
    </Button>
  );
}

/** The item's button, and its quieter link when it has one. */
function Actions({ item, first = false }: Readonly<{ item: ReadyItem; first?: boolean }>) {
  const look = first ? ({ variant: 'default', size: 'default' } as const) : ({ variant: 'outline', size: 'sm' } as const);
  return (
    <>
      {item.href ? (
        <Button asChild {...look}>
          <Link href={item.href}>{item.action}</Link>
        </Button>
      ) : (
        <Button {...look} disabled={item.busy} onClick={item.onAction}>
          {item.action}
        </Button>
      )}
      {item.more ? (
        <Button asChild variant="ghost" size={look.size}>
          <Link href={item.more.href}>{item.more.label}</Link>
        </Button>
      ) : null}
    </>
  );
}

function FirstItem({ item }: Readonly<{ item: ReadyItem }>) {
  return (
    <li className="flex items-start gap-6 py-5 pl-5 pr-3">
      <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
        <h3 className="text-xl font-medium leading-snug tracking-tight">{item.title}</h3>
        {item.detail && <p className="text-sm leading-normal text-muted-foreground">{item.detail}</p>}
        {item.source && (
          <p className="flex min-w-0 max-w-full items-center gap-1.5 text-[13px] text-muted-foreground">
            <span aria-hidden="true" className="shrink-0">
              <AppIcon icon={item.app} className="size-4" />
            </span>
            <span className="truncate">{item.source}</span>
          </p>
        )}
        <div className="mt-1.5 flex flex-wrap gap-2">
          <Actions item={item} first />
        </div>
      </div>
      {item.picture && (
        <div className="hidden w-[236px] shrink-0 self-center sm:block" aria-hidden="true">
          {item.picture}
        </div>
      )}
      <Dismiss item={item} />
    </li>
  );
}

function Row({ item }: Readonly<{ item: ReadyItem }>) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t py-3 pl-5 pr-3">
      <span aria-hidden="true" className="shrink-0">
        {item.icon ?? <AppIcon icon={item.app} className="size-6" />}
      </span>
      <div className="min-w-[180px] flex-1">
        <h3 className="text-[15px] font-medium leading-snug">{item.title}</h3>
        {item.source && <p className="mt-0.5 truncate text-[13px] text-muted-foreground">{item.source}</p>}
      </div>
      <Actions item={item} />
      <Dismiss item={item} />
    </li>
  );
}

/** "Ready for you": the first item with room to say what it is, the others a line each. Nothing at all while there is none. */
export function ReadyList({ items }: Readonly<{ items: readonly ReadyItem[] }>) {
  const t = useI18n().t.weldsuiteHome.ready;
  const [first, ...others] = items;
  if (!first) return null;
  return (
    <section aria-labelledby="home-ready" className="mb-6" data-testid="home-ready">
      <h2 id="home-ready" className="mb-2 flex items-center gap-2 text-sm font-medium">
        <span aria-hidden="true">
          <AppIcon icon="weldagent" className="size-4" />
        </span>
        {t.title}
      </h2>
      <ul className="overflow-hidden rounded-2xl border bg-card text-card-foreground">
        <FirstItem item={first} />
        {others.map((item) => (
          <Row key={item.key} item={item} />
        ))}
      </ul>
    </section>
  );
}
