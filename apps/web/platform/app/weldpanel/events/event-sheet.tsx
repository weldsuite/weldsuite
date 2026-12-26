/**
 * One event of the explorer: when and where it happened, who did it, and every
 * property it was sent with. Links to the person's profile and to the visit,
 * and narrows the list to this event or this person.
 */

import type { ReactNode } from 'react';
import { Bot, ListFilter, MonitorPlay, User } from 'lucide-react';
import type { PanelEventRow } from '@weldsuite/app-api-client/schemas/weldpanel-query';
import { Button } from '@weldsuite/ui/components/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@weldsuite/ui/components/sheet';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { countryName, formatDateTimeSeconds } from '../lib/format';
import { propertyText, visitorLabel } from '../lib/people';

interface EventSheetProps {
  /** Null while closed. */
  event: PanelEventRow | null;
  onClose: () => void;
  projectId: string;
  /** Left out without the permission to watch recordings. */
  canOpenSession: boolean;
  onOpenPerson: (event: PanelEventRow) => void;
  onOnlyEvent: (event: PanelEventRow) => void;
  onOnlyPerson: (event: PanelEventRow) => void;
  /** Left out without the permission to manage the project. */
  onMarkBot?: (event: PanelEventRow) => void;
}

function Rows({ rows }: Readonly<{ rows: ReadonlyArray<readonly [label: string, value: string]> }>) {
  return (
    <dl className="divide-y text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 py-2">
          <dt className="break-words text-muted-foreground">{label}</dt>
          <dd className="break-words">{value === '' ? '–' : value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Section({ title, children }: Readonly<{ title: string; children: ReactNode }>) {
  return (
    <section>
      <h3 className="mb-1 text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function joined(parts: ReadonlyArray<string | null>, separator: string): string {
  return parts.filter(Boolean).join(separator);
}

/** The project's own properties first, then the ones the SDK adds (`$…`), each by name. */
function propertyRows(properties: PanelEventRow['properties']): [string, string][] {
  return Object.entries(properties)
    .sort(([a], [b]) => Number(a.startsWith('$')) - Number(b.startsWith('$')) || a.localeCompare(b))
    .map(([key, value]) => [key, propertyText(value)]);
}

export function EventSheet({ event, onClose, projectId, canOpenSession, onOpenPerson, onOnlyEvent, onOnlyPerson, onMarkBot }: Readonly<EventSheetProps>) {
  const { t, language } = useI18n();
  const te = t.weldpanel.observe.events;
  const tc = t.weldpanel.observe.common;

  const details = (row: PanelEventRow): [string, string][] => {
    const device = row.deviceType ? ((tc.devices as Record<string, string>)[row.deviceType] ?? row.deviceType) : null;
    const all: [string, string][] = [
      [te.fields.person, visitorLabel(row, tc.anonymous)],
      [te.fields.page, joined([row.title, row.path], ' · ')],
      [te.fields.url, row.url ?? ''],
      [te.fields.referrer, row.referrer ?? ''],
      [te.fields.campaign, joined([row.utmSource, row.utmMedium, row.utmCampaign], ' / ')],
      [te.fields.location, joined([row.city, row.region, row.country ? countryName(row.country, language) : null], ', ')],
      [te.fields.device, joined([device, row.browser, row.os], ' · ')],
      [te.fields.detail, row.detail ?? ''],
      [te.fields.session, row.sessionId ?? ''],
      [te.fields.lib, row.lib ?? ''],
      [te.fields.eventId, row.eventId],
    ];
    // A server event has no page, device or visit: only what it carries is listed.
    return all.filter(([, value]) => value !== '');
  };

  const properties = event ? propertyRows(event.properties) : [];
  return (
    <Sheet
      open={event !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent className="gap-0 overflow-y-auto overscroll-contain sm:max-w-md">
        {event && (
          <>
            <SheetHeader className="pr-10">
              <SheetTitle className="break-words">{event.name}</SheetTitle>
              <SheetDescription>{formatDateTimeSeconds(event.ts, language)}</SheetDescription>
            </SheetHeader>
            <div className="space-y-6 px-4 pb-6">
              <div className="flex flex-wrap gap-2">
                {/* Anonymous visitors have no profile to open. */}
                {event.userId && (
                  <Button type="button" variant="outline" size="sm" onClick={() => onOpenPerson(event)}>
                    <User />
                    {te.openPerson}
                  </Button>
                )}
                {event.sessionId && canOpenSession && (
                  <Button asChild variant="outline" size="sm">
                    <Link href={`/weldpanel/recordings/${encodeURIComponent(event.sessionId)}?project=${encodeURIComponent(projectId)}`}>
                      <MonitorPlay />
                      {te.openSession}
                    </Link>
                  </Button>
                )}
                <Button type="button" variant="outline" size="sm" onClick={() => onOnlyEvent(event)}>
                  <ListFilter />
                  {te.onlyEvent}
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => onOnlyPerson(event)}>
                  <ListFilter />
                  {te.onlyPerson}
                </Button>
                {/* Events a server sent have no visitor in a browser to filter out. */}
                {onMarkBot && event.lib !== 'server' && (
                  <Button type="button" variant="outline" size="sm" onClick={() => onMarkBot(event)}>
                    <Bot />
                    {t.weldpanel.observe.bots.markAsBot}
                  </Button>
                )}
              </div>
              <Section title={te.properties}>
                {properties.length > 0 ? <Rows rows={properties} /> : <p className="text-sm text-muted-foreground">{te.noProperties}</p>}
              </Section>
              <Section title={te.details}>
                <Rows rows={details(event)} />
              </Section>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
