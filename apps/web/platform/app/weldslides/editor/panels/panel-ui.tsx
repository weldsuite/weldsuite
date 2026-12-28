import { createContext, useContext, useEffect, useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { getLocale } from '@weldsuite/i18n';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { useI18n } from '@/lib/i18n/provider';
import type { SlidesController } from '../model/slides-controller';

/** True inside the sheet a panel opens in on a narrow screen: it then fills the sheet instead of sitting beside the slide. */
export const InSheetContext = createContext(false);

/** A panel beside the slide: a title row with a close button, then its content. */
export function PanelShell({ title, controller: ctl, children, width = 'w-72' }: { title: string; controller: SlidesController; children: ReactNode; width?: string }) {
  const { t } = useI18n();
  const inSheet = useContext(InSheetContext);
  return (
    <aside className={inSheet ? 'flex min-h-0 w-full flex-1 flex-col bg-background' : `flex ${width} shrink-0 flex-col border-l bg-background`} aria-label={title}>
      <div className="flex h-10 shrink-0 items-center gap-2 border-b px-3 text-sm">
        <h2 className="font-medium">{title}</h2>
        <button type="button" aria-label={t.weldslides.panels.close} className="ml-auto rounded p-1 hover:bg-accent [@media(pointer:coarse)]:p-3" onClick={() => ctl.setPanel(null)}>
          <X className="size-4" />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3 text-sm">{children}</div>
    </aside>
  );
}

/** A group of controls under a small heading. */
export function PanelSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

export const FIELD = 'h-8 w-full rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';

/** A number as the app's language writes it ("143.75", "143,75"): the browser's own number field follows the browser's language. */
const showNumber = (value: number) => new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 2, useGrouping: false }).format(value);

/** What was typed as a number, with a point or a comma; NaN when it is none. */
function readNumber(text: string): number {
  const plain = text.trim().replace('\u2212', '-').replace(',', '.');
  return plain === '' ? Number.NaN : Number(plain);
}

/** A labelled number input that commits on blur or Enter; the up and down arrows change it by `step`. */
export function NumField({ label, value, onCommit, min, max, step = 1, suffix, disabled }: { label: string; value: number | undefined; onCommit: (value: number) => void; min?: number; max?: number; step?: number; suffix?: string; disabled?: boolean }) {
  const id = useId();
  const shown = value === undefined ? '' : showNumber(value);
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);
  const clamp = (n: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));
  const commit = () => {
    // Left as it was shown: not a change, whatever was rounded off to show it.
    if (draft === shown) return;
    const n = readNumber(draft);
    if (!Number.isFinite(n)) {
      setDraft(shown);
      return;
    }
    const clamped = clamp(n);
    setDraft(showNumber(clamped));
    if (clamped !== value) onCommit(clamped);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'Enter') commit();
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const n = readNumber(draft);
    setDraft(showNumber(clamp((Number.isFinite(n) ? n : (value ?? 0)) + (e.key === 'ArrowUp' ? step : -step))));
  };
  const typed = readNumber(draft);
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type="text"
          role="spinbutton"
          inputMode="decimal"
          autoComplete="off"
          aria-valuenow={Number.isFinite(typed) ? typed : undefined}
          aria-valuemin={min}
          aria-valuemax={max}
          className={`${FIELD} ${suffix ? 'pr-7' : ''}`}
          value={draft}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={onKeyDown}
        />
        {suffix && <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">{suffix}</span>}
      </div>
    </div>
  );
}

/** A row of toggle buttons, one pressed; `stacked` puts them under one another, for labels too long for a third of the panel. */
export function Choice<T extends string>({ label, value, options, onChange, disabled, stacked }: { label: string; value: T | undefined; options: { value: T; label: string }[]; onChange: (value: T) => void; disabled?: boolean; stacked?: boolean }) {
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <div className={`flex overflow-hidden rounded-md border ${stacked ? 'flex-col divide-y' : ''}`}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={value === o.value}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className={`${stacked ? 'min-h-8 py-1.5 text-start' : 'h-8 flex-1 truncate'} px-2 text-xs hover:bg-accent disabled:opacity-50 ${value === o.value ? 'bg-accent font-medium' : ''}`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

interface PickOption<T extends string> {
  value: T;
  label: string;
}

/** A dropdown with its label above it, or (`hideLabel`) only read out. An empty `value` shows `placeholder`. */
export function PickField<T extends string>({
  label,
  hideLabel,
  value,
  options,
  groups,
  placeholder,
  onChange,
  disabled,
}: Readonly<{
  label: string;
  hideLabel?: boolean;
  value: T | '';
  options?: PickOption<T>[];
  /** Options under headings, instead of `options`. */
  groups?: { label: string; options: PickOption<T>[] }[];
  placeholder?: string;
  onChange: (value: T) => void;
  disabled?: boolean;
}>) {
  const id = useId();
  const item = (o: PickOption<T>) => (
    <SelectItem key={o.value} value={o.value}>
      {o.label}
    </SelectItem>
  );
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {!hideLabel && (
        <label htmlFor={id} className="text-xs text-muted-foreground">
          {label}
        </label>
      )}
      <Select value={value} disabled={disabled} onValueChange={(next) => onChange(next as T)}>
        <SelectTrigger id={id} size="sm" aria-label={hideLabel ? label : undefined}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options?.map(item)}
          {groups?.map((group) => (
            <SelectGroup key={group.label}>
              <SelectLabel>{group.label}</SelectLabel>
              {group.options.map(item)}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** A labelled checkbox row. */
export function CheckRow({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <Checkbox id={id} checked={checked} disabled={disabled} onCheckedChange={(next) => onChange(next === true)} />
      <label htmlFor={id} className="text-sm">
        {label}
      </label>
    </div>
  );
}

/** A colour picker with a button that takes the colour off. Without a colour the field shows none (struck through), not the picker's own first colour. */
export function ColorRow({ label, value, none, noneLabel, onPick, onNone, themeNote }: { label: string; value: string | undefined; none: boolean; noneLabel: string; onPick: (hex: string) => void; onNone: () => void; themeNote?: string }) {
  return (
    <div className="flex items-end gap-2">
      <div className="flex flex-1 flex-col gap-1">
        <span className="text-xs text-muted-foreground">{label}</span>
        <span className="relative block">
          <input type="color" aria-label={label} className="block h-8 w-full cursor-pointer rounded-md border bg-background p-0.5" value={value ?? '#4f46e5'} onChange={(e) => onPick(e.target.value)} title={themeNote} />
          {value === undefined && (
            <span aria-hidden data-slot="no-color" className="pointer-events-none absolute inset-0.5 rounded bg-white" style={{ backgroundImage: 'linear-gradient(to top right, transparent calc(50% - 1px), #dc2626 calc(50% - 1px), #dc2626 calc(50% + 1px), transparent calc(50% + 1px))' }} />
          )}
        </span>
      </div>
      <button type="button" className={`h-8 rounded-md border px-2 text-xs hover:bg-accent ${none ? 'bg-accent' : ''}`} aria-pressed={none} onClick={onNone}>
        {noneLabel}
      </button>
    </div>
  );
}
