/**
 * Import in the open spreadsheet: a file from WeldDrive or the computer
 * (.xlsx, .csv, .tsv), then where it goes (new tabs, over the active tab,
 * under its data, at the selected cell) and, for delimited text, how it is
 * split and read. The import is one change: Ctrl+Z takes it out again.
 */

import { useId, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { toast } from 'sonner';
import { FileSpreadsheet, Loader2, Upload } from 'lucide-react';
import { SHEET_IMPORT_MAX_BYTES } from '@weldsuite/app-api-client/schemas/sheets';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Input } from '@weldsuite/ui/components/input';
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { DriveFilePickerDialog } from '@/app/welddrive/components/drive-file-picker-dialog';
import { canOpenInWeldSheets, fetchDriveFileContent } from '@/app/welddrive/components/drive-file-card';
import type { UnifiedFile } from '@/lib/api/domains/welddrive';
import { useI18n } from '@/lib/i18n/provider';
import {
  DEFAULT_CHOICES,
  IMPORT_LOCATIONS,
  SEPARATOR_CHOICES,
  activeCellLabel,
  importFailureCode,
  importInto,
  previewImport,
  previewRows,
  separatorOf,
  type ImportChoices,
  type ImportFailureCode,
  type ImportLocation,
  type ImportOutcome,
  type ImportPreview,
  type ImportSource,
} from '../editor/model/import';
import type { SheetController } from '../editor/model/sheet-controller';
import { IMPORT_ACCEPT } from '../files';

type I18n = ReturnType<typeof useI18n>;
type FileStrings = I18n['t']['weldsheets']['files'];

/** Where the import is: choosing a file, reading it, or asking how to import it. */
type Step = { kind: 'idle' } | { kind: 'picking' } | { kind: 'reading' } | { kind: 'options'; source: ImportSource; preview: ImportPreview };

/**
 * The header's Import button and what it opens. With `drive` the file comes
 * from the WeldDrive picker (which has an upload tab); without it (the
 * signed-out preview, or no access to WeldDrive) from the computer only.
 */
export function ImportButton({ controller, drive }: Readonly<{ controller: SheetController; drive: boolean }>) {
  const { t, format } = useI18n();
  const tf = t.weldsheets.files;
  const [step, setStep] = useState<Step>({ kind: 'idle' });
  const inputRef = useRef<HTMLInputElement>(null);
  useSyncExternalStore(controller.subscribe, controller.getVersion);

  /**
   * Reads a picked file far enough to ask how to import it. From WeldDrive the
   * picker stays open meanwhile, its button busy; an upload says so in a toast.
   */
  const open = async (name: string, load: () => Promise<Uint8Array>, inPicker: boolean) => {
    if (!inPicker) setStep({ kind: 'reading' });
    const pending = inPicker ? null : toast.loading(format(tf.reading, { name }));
    try {
      const source = { name, bytes: await load() };
      const preview = await previewImport(source, controller.options.locale);
      setStep({ kind: 'options', source, preview });
    } catch (err) {
      setStep({ kind: 'idle' });
      announceFailure(err, name, tf, format);
    } finally {
      if (pending !== null) toast.dismiss(pending);
    }
  };

  const fromComputer = (file: File | undefined) => {
    if (!file) return;
    if (file.size > SHEET_IMPORT_MAX_BYTES) {
      toast.error(format(tf.failed, { name: file.name }), { description: tf.tooLarge });
      return;
    }
    void open(file.name, async () => new Uint8Array(await file.arrayBuffer()), false);
  };

  const fromDrive = async (files: UnifiedFile[]) => {
    const file = files[0];
    if (!file) return;
    if ((file.fileSize ?? 0) > SHEET_IMPORT_MAX_BYTES) {
      toast.error(format(tf.failed, { name: file.name }), { description: tf.tooLarge });
      return;
    }
    const load = async () => {
      const response = await fetchDriveFileContent(file.id);
      if (!response.ok) throw new DriveReadError();
      return new Uint8Array(await response.arrayBuffer());
    };
    await open(file.name, load, true);
  };

  if (controller.readOnly) return null;
  const busy = step.kind === 'reading';
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="h-8 max-sm:w-8 max-sm:px-0"
        aria-label={tf.import}
        title={tf.import}
        disabled={busy}
        onClick={() => (drive ? setStep({ kind: 'picking' }) : inputRef.current?.click())}
      >
        {busy ? <Loader2 className="animate-spin sm:hidden" /> : <Upload className="sm:hidden" />}
        <span className="max-sm:sr-only">{tf.import}</span>
      </Button>
      <input
        ref={inputRef}
        type="file"
        accept={IMPORT_ACCEPT}
        hidden
        onChange={(e) => {
          fromComputer(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {step.kind === 'picking' && (
        <DriveFilePickerDialog
          title={tf.importTitle}
          description={tf.pickerDescription}
          confirmLabel={tf.pickerConfirm}
          pendingLabel={tf.pickerPending}
          fileType="spreadsheet"
          accept={canOpenInWeldSheets}
          maxSelect={1}
          upload={{ accept: IMPORT_ACCEPT, onFiles: (files) => fromComputer(files[0]) }}
          onConfirm={fromDrive}
          // Choosing a file moves on to reading it; only closing the picker otherwise ends the import.
          onClose={() => setStep((current) => (current.kind === 'picking' ? { kind: 'idle' } : current))}
        />
      )}
      {step.kind === 'options' && (
        <ImportOptionsDialog controller={controller} source={step.source} preview={step.preview} onClose={() => setStep({ kind: 'idle' })} />
      )}
    </>
  );
}

class DriveReadError extends Error {}

/** "Import a file": where it goes and, for delimited text, how it is read, with a preview. */
function ImportOptionsDialog({
  controller,
  source,
  preview,
  onClose,
}: Readonly<{
  controller: SheetController;
  source: ImportSource;
  preview: ImportPreview;
  onClose: () => void;
}>) {
  const { t, format } = useI18n();
  const tf = t.weldsheets.files;
  const ids = useId();
  const [choices, setChoices] = useState<ImportChoices>(DEFAULT_CHOICES);
  const [pending, setPending] = useState(false);
  const set = (patch: Partial<ImportChoices>) => setChoices((current) => ({ ...current, ...patch }));

  // What the labels name: the tab and cell as they were when the dialog opened.
  const [{ tabName, cell }] = useState(() => ({ tabName: controller.sheet.name, cell: activeCellLabel(controller) }));
  const delimited = preview.text !== null;
  const separator = preview.text === null ? null : separatorOf(choices, preview.text);
  const rows = useMemo(() => (preview.text !== null && separator ? previewRows(preview.text, separator) : []), [preview.text, separator]);

  const locationLabel = (location: ImportLocation) => {
    switch (location) {
      case 'newSheets':
        return preview.sheets.length > 1 ? tf.locations.newSheets : tf.locations.newSheet;
      case 'replaceSheet':
        return format(tf.locations.replaceSheet, { name: tabName });
      case 'append':
        return format(tf.locations.append, { name: tabName });
      case 'atCell':
        return format(tf.locations.atCell, { cell });
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    setPending(true);
    try {
      const outcome = await importInto(controller, source, choices, preview);
      announceDone(source.name, outcome, tf, format);
      onClose();
    } catch (err) {
      // The dialog stays open: another location, or other options, may work.
      announceFailure(err, source.name, tf, format);
      setPending(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{tf.importTitle}</DialogTitle>
          <DialogDescription className="flex min-w-0 items-center gap-2">
            <FileSpreadsheet className="size-4 shrink-0 text-green-600" aria-hidden />
            <span className="truncate" title={source.name}>
              {source.name}
            </span>
          </DialogDescription>
        </DialogHeader>
        <form aria-label={tf.importTitle} className="flex min-w-0 flex-col gap-5" onSubmit={(e) => void submit(e)}>
          <fieldset className="flex flex-col gap-2" disabled={pending}>
            <legend id={`${ids}-location`} className="mb-2 text-xs font-medium text-muted-foreground">
              {tf.location}
            </legend>
            <RadioGroup
              name="location"
              aria-labelledby={`${ids}-location`}
              value={choices.location}
              onValueChange={(value) => set({ location: value as ImportLocation })}
              className="gap-2"
            >
              {IMPORT_LOCATIONS.map((location) => (
                <label key={location} className="flex min-w-0 items-center gap-2 text-sm">
                  <RadioGroupItem value={location} />
                  <span className="truncate">{locationLabel(location)}</span>
                </label>
              ))}
            </RadioGroup>
          </fieldset>

          {preview.sheets.length > 1 && choices.location !== 'newSheets' && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${ids}-source`} className="text-xs font-medium text-muted-foreground">
                {tf.sourceSheet}
              </label>
              <Select value={String(choices.source)} onValueChange={(value) => set({ source: Number(value) })} disabled={pending}>
                <SelectTrigger id={`${ids}-source`} size="sm" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {preview.sheets.map((name, index) => (
                    <SelectItem key={`${index}:${name}`} value={String(index)}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {delimited && (
            <>
              <fieldset className="flex flex-col gap-2" disabled={pending}>
                <legend id={`${ids}-separator`} className="mb-2 text-xs font-medium text-muted-foreground">
                  {tf.separator}
                </legend>
                <RadioGroup
                  name="separator"
                  aria-labelledby={`${ids}-separator`}
                  value={choices.separator}
                  onValueChange={(value) => set({ separator: value as ImportChoices['separator'] })}
                  className="grid-cols-[repeat(2,max-content)] gap-x-6 gap-y-2 sm:grid-cols-[repeat(3,max-content)]"
                >
                  {SEPARATOR_CHOICES.map((choice) => (
                    <label key={choice} className="flex items-center gap-2 text-sm">
                      <RadioGroupItem value={choice} />
                      {tf.separators[choice]}
                    </label>
                  ))}
                </RadioGroup>
                {choices.separator === 'custom' && (
                  <Input
                    name="customSeparator"
                    aria-label={tf.customSeparator}
                    className="h-8 w-16 text-center font-mono text-sm"
                    value={choices.customSeparator}
                    maxLength={1}
                    required
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    autoFocus
                    onChange={(e) => set({ customSeparator: e.target.value })}
                  />
                )}
              </fieldset>

              <div className="flex items-center gap-2">
                <Checkbox
                  id={`${ids}-convert`}
                  name="convert"
                  checked={choices.convert}
                  disabled={pending}
                  onCheckedChange={(checked) => set({ convert: checked === true })}
                />
                <label htmlFor={`${ids}-convert`} className="text-sm">
                  {tf.convert}
                </label>
              </div>

              {rows.length > 0 && <PreviewTable rows={rows} caption={tf.preview} />}
            </>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
              {tf.cancel}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="animate-spin" />}
              {pending ? tf.importingData : tf.importData}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The first rows of delimited text as the separator splits them. */
function PreviewTable({ rows, caption }: Readonly<{ rows: string[][]; caption: string }>) {
  const width = rows.reduce((n, row) => Math.max(n, row.length), 0);
  // Each row is a line of the file, from the first: its line number names it.
  const lines = rows.map((cells, index) => ({ line: index + 1, cells }));
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-xs font-medium text-muted-foreground" aria-hidden>
        {caption}
      </span>
      <div className="custom-scrollbar max-h-40 overflow-auto rounded-md border border-border">
        <table className="w-full border-collapse text-xs">
          <caption className="sr-only">{caption}</caption>
          <tbody>
            {lines.map(({ line, cells }) => (
              <tr key={line} className="border-b border-border last:border-b-0">
                {Array.from({ length: width }, (_, c) => (
                  <td key={c} className="max-w-32 truncate border-r border-border px-2 py-1 last:border-r-0" title={cells[c] ?? ''}>
                    {cells[c] ?? ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** "Imported X", saying what the spreadsheet did not take from it. */
function announceDone(name: string, outcome: ImportOutcome, tf: FileStrings, format: I18n['format']): void {
  const left = outcome.warnings.map((w) => tf.warnings[w]);
  if (outcome.namesKept > 0) left.push(tf.namesKept);
  if (left.length > 0) toast.warning(format(tf.imported, { name }), { description: format(tf.leftOut, { list: left.join(', ') }) });
  else toast.success(format(tf.imported, { name }));
}

function announceFailure(err: unknown, name: string, tf: FileStrings, format: I18n['format']): void {
  const reasons: Record<ImportFailureCode, string> = {
    too_large: tf.tooLarge,
    unsupported: tf.unsupported,
    not_spreadsheet: tf.notSpreadsheet,
    corrupt: tf.corrupt,
    empty: tf.empty,
    noData: tf.noData,
    doesNotFit: tf.doesNotFit,
    tooLargeHere: tf.tooLargeHere,
    readOnly: tf.readOnly,
  };
  const code = importFailureCode(err);
  let description: string | undefined;
  if (err instanceof DriveReadError) description = tf.driveFailed;
  else if (code) description = reasons[code];
  toast.error(format(tf.failed, { name }), description ? { description } : undefined);
}
