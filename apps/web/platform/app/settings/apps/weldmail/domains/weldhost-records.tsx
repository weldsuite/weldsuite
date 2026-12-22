'use client';

import { CheckCircle2, Circle, CircleAlert, Clock } from 'lucide-react';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import type { MailDnsRecord, MailDomainRow } from '@weldsuite/app-api-client/domains/mail-domains';
import { Link } from '@/lib/router';
import type { TranslationNamespaces } from '@/lib/i18n';

type DomainLabels = TranslationNamespaces['settings']['weldmail']['domains'];
type ZoneLabels = DomainLabels['weldHost'];

/** Whether a record still has to go into the domain's WeldHost zone. */
export function missesFromZone(record: MailDnsRecord): boolean {
  return record.zone?.state !== 'present';
}

/** Whether the page has to say why a record is not in the domain's WeldHost zone. */
export function hasZoneProblem(record: MailDnsRecord): boolean {
  switch (record.zone?.state) {
    case undefined:
    case 'present':
    case 'missing':
      return false;
    case 'conflict':
      // The DMARC banners say what to do about the record that is there.
      if (record.purpose === 'dmarc' && record.dmarc && record.dmarc.state !== 'missing') {
        return false;
      }
      return !record.verified;
    default:
      // A DMARC record of someone else's counts as found, but is not ours to replace.
      return record.purpose === 'dmarc' || !record.verified;
  }
}

/** Where a record stands: found in the public DNS, else what its WeldHost zone says. */
export function RecordStatus({
  record,
  labels,
}: Readonly<{ record: MailDnsRecord; labels: DomainLabels }>) {
  if (record.verified) {
    return (
      <span className="flex items-center gap-1 text-xs text-green-600">
        <CheckCircle2 className="size-3.5" aria-hidden="true" />
        {labels.recordFound}
      </span>
    );
  }
  switch (record.zone?.state) {
    case 'present':
      return (
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <Clock className="size-3.5" aria-hidden="true" />
          {labels.weldHost.statusAdded}
        </span>
      );
    case 'conflict':
    case 'locked':
    case 'weldreach':
    case 'held':
    case 'failed':
      return (
        <span className="flex items-center gap-1 text-xs text-yellow-700 dark:text-yellow-400">
          <CircleAlert className="size-3.5" aria-hidden="true" />
          {problemStatus(record.zone.state, labels.weldHost)}
        </span>
      );
    default:
      return (
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <Circle className="size-3.5" aria-hidden="true" />
          {labels.recordMissing}
        </span>
      );
  }
}

function problemStatus(state: string, labels: ZoneLabels): string {
  if (state === 'held') return labels.statusHeld;
  if (state === 'failed') return labels.statusFailed;
  return labels.statusConflict;
}

/** The part of an SPF record that lets WeldSuite send: its include, or `mx`. */
function spfTerm(value: string): string {
  return value.split(/\s+/).find((t) => t.startsWith('include:') || t === 'mx') ?? value;
}

interface Note {
  key: string;
  text: string;
}

/** What to do about each record that is not in the zone; the same trouble is said once. */
function zoneNotes(records: MailDnsRecord[], labels: DomainLabels): Note[] {
  const { notes } = labels.weldHost;
  const purposeOf = (record: MailDnsRecord) =>
    record.purpose && record.purpose in labels.purposes
      ? labels.purposes[record.purpose as keyof DomainLabels['purposes']]
      : record.name;
  const result: Note[] = [];
  const shared = new Map<string, { text: string; purposes: string[] }>();
  const share = (key: string, text: string, record: MailDnsRecord) => {
    const entry = shared.get(key) ?? { text, purposes: [] };
    entry.purposes.push(purposeOf(record));
    shared.set(key, entry);
  };

  for (const record of records) {
    const { zone } = record;
    if (!zone || !hasZoneProblem(record)) continue;
    const found = (zone.found ?? []).join(', ');
    const key = `${record.type}-${record.name}-${record.purpose ?? ''}`;
    const fill = (text: string) =>
      text
        .replace('{term}', () => spfTerm(record.value))
        .replace('{name}', () => record.name)
        .replace('{reason}', () => zone.reason ?? '')
        .replace('{found}', () => found);
    switch (zone.state) {
      case 'conflict':
        if (record.purpose === 'mx') result.push({ key, text: fill(notes.mx) });
        else if (record.purpose === 'spf') result.push({ key, text: fill(notes.spf) });
        else result.push({ key, text: fill(notes.other) });
        break;
      case 'held':
        result.push({ key, text: fill(notes.held) });
        break;
      case 'locked':
        result.push({ key, text: fill(notes.locked) });
        break;
      case 'weldreach':
        share('weldreach', notes.weldReach, record);
        break;
      case 'failed':
        share(
          `failed-${zone.message ?? ''}`,
          notes.failed.replace('{message}', () => zone.message ?? ''),
          record,
        );
        break;
      default:
    }
  }
  for (const [key, { text, purposes }] of shared) {
    result.push({ key, text: text.replace('{records}', () => purposes.join(', ')) });
  }
  return result;
}

/** Why records are not in the domain's WeldHost zone yet, and what the user can do about each. */
export function ZoneNotes({
  domain,
  labels,
}: Readonly<{ domain: MailDomainRow; labels: DomainLabels }>) {
  const notes = zoneNotes(domain.dnsRecords ?? [], labels);
  if (notes.length === 0) return null;
  return (
    <InfoBanner
      variant="warning"
      title={labels.weldHost.notesTitle}
      data-testid="weldhost-notes"
    >
      <ul className="list-disc space-y-1 pl-4">
        {notes.map((note) => (
          <li key={note.key} className="break-words">
            {note.text}
          </li>
        ))}
      </ul>
      {domain.weldHostDomainId && (
        <Link
          href={`/weldhost/domains/${domain.weldHostDomainId}`}
          className="mt-2 inline-block font-medium underline underline-offset-4"
        >
          {labels.weldHost.open}
        </Link>
      )}
    </InfoBanner>
  );
}
