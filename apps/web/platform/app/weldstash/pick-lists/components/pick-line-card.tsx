import { Check, MapPin, SkipForward } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { NumberInput } from '@weldsuite/ui/components/number-input';
import { SoftBadge, type SoftTone } from '@weldsuite/ui/components/soft-badge';
import { getTranslations } from '@/lib/i18n';
import { pickLineStatusLabel } from '../lib/pick-list-status';
import { buildConfirmInput, isLineResolved, type PickLine } from '../lib/picking';

const TONES: Record<string, SoftTone> = {
  pending: 'neutral',
  picked: 'success',
  partial: 'warning',
  short: 'warning',
  skipped: 'warning',
};

interface PickLineCardProps {
  line: PickLine;
  /** Units counted on this line so far (scans or the stepper); not yet sent. */
  counted: number;
  /** The code the units were counted with, when a scan did it. */
  code?: string;
  busy: boolean;
  onCountChange: (line: PickLine, counted: number) => void;
  onTick: (line: PickLine) => void;
  onShort: (line: PickLine) => void;
  onSkip: (line: PickLine) => void;
}

/** One line of the picking screen: where it is, what it is, how many, and what the picker can do with it. */
export function PickLineCard({
  line,
  counted,
  code,
  busy,
  onCountChange,
  onTick,
  onShort,
  onSkip,
}: Readonly<PickLineCardProps>) {
  const t = getTranslations('weldstash').picking;
  const status = line.status ?? 'pending';
  const resolved = isLineResolved(line);
  const label = line.sku || line.name;
  // A tick, a short pick and a skip are confirmed with the line's own SKU (or
  // the code already scanned for it); without either, only a scan can do it.
  const confirmable = buildConfirmInput(line, 0, { scanned: code }) !== null;
  const statusLabel = pickLineStatusLabel(status);

  return (
    <li
      className="space-y-3 rounded-lg border bg-card p-3 data-[resolved=true]:bg-muted/40 data-[resolved=true]:text-muted-foreground sm:p-4"
      data-resolved={resolved}
      data-testid={`line-${line.id}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <p className="flex items-center gap-1.5 text-lg font-semibold">
            <MapPin className="size-4 shrink-0" aria-hidden="true" />
            <span>
              <span className="sr-only">{t.location}: </span>
              {line.locationCode || t.noLocation}
            </span>
          </p>
          <p className="break-words font-medium">{line.name}</p>
          <p className="text-sm text-muted-foreground">
            {t.sku}: {line.sku || t.noSku}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <SoftBadge tone={TONES[status] ?? 'neutral'}>{statusLabel}</SoftBadge>
          <p className="text-sm">
            {resolved
              ? `${line.quantityPicked ?? 0} / ${line.quantityRequired}`
              : t.required.replace('{count}', String(line.quantityRequired))}
          </p>
        </div>
      </div>

      {resolved ? null : (
        <>
          <NumberInput
            stepper
            min={0}
            max={line.quantityRequired}
            value={counted}
            onValueChange={(value) => onCountChange(line, value ?? 0)}
            disabled={busy}
            aria-label={t.countedLabel.replace('{name}', label)}
            className="w-full max-w-60"
          />
          {confirmable ? null : <p className="text-sm text-muted-foreground">{t.needsScan}</p>}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              className="min-h-11 flex-1 sm:flex-none"
              disabled={busy || !confirmable}
              aria-label={t.tickLabel.replace('{name}', label)}
              onClick={() => onTick(line)}
            >
              <Check aria-hidden="true" />
              {t.tick}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="min-h-11 flex-1 sm:flex-none"
              disabled={busy || !confirmable || counted >= line.quantityRequired || counted === 0}
              aria-label={t.shortLabel.replace('{name}', label)}
              onClick={() => onShort(line)}
            >
              {t.shortPick}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="min-h-11 flex-1 sm:flex-none"
              disabled={busy || !confirmable}
              aria-label={t.skipLabel.replace('{name}', label)}
              onClick={() => onSkip(line)}
            >
              <SkipForward aria-hidden="true" />
              {t.skip}
            </Button>
          </div>
        </>
      )}
    </li>
  );
}
