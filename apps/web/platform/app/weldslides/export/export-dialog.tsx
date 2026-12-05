import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import type { HandoutsPerPage, PdfMode, Presentation } from '@weldsuite/slides-engine';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Progress } from '@weldsuite/ui/components/progress';
import { SegmentedControl } from '@weldsuite/ui/components/segmented-control';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n/provider';
import { mediaFetcher } from '../files';
import {
  DeckImages,
  ExportError,
  VIDEO_QUALITIES,
  canMakeVideo,
  deckPdf,
  deckPictures,
  deckVideo,
  exportSize,
  exportSlides,
  fileBaseName,
  saveFile,
  slidePicture,
  type VideoQuality,
} from './export-files';

type Kind = 'pdf' | 'png' | 'jpeg' | 'mp4';
type Scope = 'current' | 'all';
type SizeKey = 'small' | 'medium' | 'large';

const PER_PAGE: readonly HandoutsPerPage[] = [2, 3, 4, 6, 9];
/** Longer side of the pictures, in pixels. */
const PICTURE_SIDE: Record<SizeKey, number> = { small: 1280, medium: 1920, large: 3840 };
const DEFAULT_SECONDS = 5;
const MAX_SECONDS = 600;

interface Running {
  label: string;
  /** 0 to 100; null while the share done can't be told. */
  progress: number | null;
}

export interface ExportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  presentation: Presentation;
  title: string;
  /** The slide on screen, for "current slide" pictures; the first shown slide without it. */
  slideId?: string;
}

/**
 * Export a deck: a PDF (slides, notes pages or handouts), pictures (the
 * current slide, or every slide in a .zip) or an MP4 video. Everything is made
 * in the browser and saved as a download; closing the dialog cancels.
 */
export function ExportDialog({ open, onOpenChange, presentation: p, title, slideId }: ExportDialogProps) {
  const { t, format, language } = useI18n();
  const te = t.weldslidesFiles.export;
  const { getToken } = useAuth();
  const id = useId();
  const videoOk = useMemo(() => canMakeVideo(), []);

  const [kind, setKind] = useState<Kind>('pdf');
  const [mode, setMode] = useState<PdfMode>('slides');
  const [perPage, setPerPage] = useState<HandoutsPerPage>(6);
  const [paper, setPaper] = useState<'a4' | 'letter'>('a4');
  const [hidden, setHidden] = useState(false);
  const [scope, setScope] = useState<Scope>('current');
  const [size, setSize] = useState<SizeKey>('medium');
  const [quality, setQuality] = useState<VideoQuality>('1080p');
  const [seconds, setSeconds] = useState(String(DEFAULT_SECONDS));
  const [running, setRunning] = useState<Running | null>(null);
  const [status, setStatus] = useState('');
  const abort = useRef<AbortController | null>(null);
  const exportButton = useRef<HTMLButtonElement>(null);

  // Closing the dialog, or leaving the editor, stops an export.
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    if (!open) abort.current?.abort();
  }, [open]);

  const slides = p.slides();
  const hasHidden = slides.some((s) => s.hidden);
  const currentId = (slideId && slides.some((s) => s.id === slideId) ? slideId : undefined) ?? exportSlides(p, false)[0]?.id ?? slides[0]?.id;
  const busy = running !== null;
  const showHidden = hasHidden && (kind === 'pdf' || kind === 'mp4' || scope === 'all');

  const kinds = useMemo(
    () => [
      { value: 'pdf' as const, label: te.formats.pdf },
      { value: 'png' as const, label: te.formats.png },
      { value: 'jpeg' as const, label: te.formats.jpeg },
      ...(videoOk ? [{ value: 'mp4' as const, label: te.formats.mp4 }] : []),
    ],
    [te, videoOk],
  );

  const change = (next: boolean) => {
    if (!next) abort.current?.abort();
    onOpenChange(next);
  };

  const run = async () => {
    if (busy) return;
    const controller = new AbortController();
    abort.current = controller;
    setStatus('');
    const base = fileBaseName(title);
    const images = new DeckImages(mediaFetcher(getToken));
    const onProgress = (fraction: number) => setRunning((r) => (r ? { ...r, progress: Math.round(fraction * 100) } : r));
    const runOpts = { signal: controller.signal, onProgress };
    try {
      let blob: Blob;
      let fileName: string;
      if (kind === 'pdf') {
        setRunning({ label: te.makingPdf, progress: null });
        blob = await deckPdf(p, { mode, perPage, hidden, paper }, { title, locale: language }, images);
        fileName = `${base}.pdf`;
      } else if (kind === 'mp4') {
        setRunning({ label: te.makingVideo, progress: 0 });
        const secs = Math.min(MAX_SECONDS, Math.max(0.5, Number(seconds.replace(',', '.')) || DEFAULT_SECONDS));
        blob = await deckVideo(p, { quality, defaultSeconds: secs, hidden, locale: language }, images, runOpts);
        fileName = `${base}.mp4`;
      } else {
        const choice = { format: kind, side: PICTURE_SIDE[size], locale: language };
        const ext = kind === 'jpeg' ? 'jpg' : 'png';
        if (scope === 'all') {
          setRunning({ label: te.makingPictures, progress: 0 });
          blob = await deckPictures(p, { ...choice, hidden, baseName: base }, images, runOpts);
          fileName = `${base}.zip`;
        } else {
          if (!currentId) throw new ExportError('noSlides');
          setRunning({ label: te.makingPicture, progress: null });
          blob = await slidePicture(p, currentId, choice, images);
          fileName = `${base}-${String(p.slideNumber(currentId)).padStart(2, '0')}.${ext}`;
        }
      }
      if (controller.signal.aborted) throw new ExportError('cancelled');
      saveFile(blob, fileName);
      toast.success(format(te.done, { name: fileName }));
      onOpenChange(false);
    } catch (err) {
      const code = err instanceof ExportError ? err.code : null;
      if (code === 'cancelled' || controller.signal.aborted) setStatus(te.cancelled);
      else toast.error(code === 'noSlides' ? te.noSlides : code === 'noVideoCodec' ? te.noVideoCodec : te.failed);
    } finally {
      images.close();
      if (abort.current === controller) abort.current = null;
      setRunning(null);
    }
  };

  const sizeLabel = (key: SizeKey) => {
    const { width, height } = exportSize(p, PICTURE_SIDE[key], 'long');
    return format(te.sizeOption, { label: te.sizes[key], width, height });
  };

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent
        className="sm:max-w-md"
        onOpenAutoFocus={(e) => {
          // The primary action takes focus, so Enter exports with the defaults.
          e.preventDefault();
          exportButton.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{te.title}</DialogTitle>
          <DialogDescription>{format(te.description, { name: title })}</DialogDescription>
        </DialogHeader>

        <form
          id={`${id}-form`}
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void run();
          }}
        >
          <fieldset disabled={busy} className="space-y-4 disabled:opacity-60">
            <Field label={te.format}>
              <SegmentedControl options={kinds} value={kind} onChange={setKind} ariaLabel={te.format} />
            </Field>

            {kind === 'pdf' ? (
              <>
                <Field label={te.layout}>
                  <SegmentedControl
                    options={[
                      { value: 'slides', label: te.layouts.slides },
                      { value: 'notes', label: te.layouts.notes },
                      { value: 'handouts', label: te.layouts.handouts },
                    ]}
                    value={mode}
                    onChange={setMode}
                    ariaLabel={te.layout}
                  />
                </Field>
                {mode !== 'slides' ? (
                  <div className="grid grid-cols-2 gap-3">
                    {mode === 'handouts' ? (
                      <Field label={te.perPage} htmlFor={`${id}-per-page`}>
                        <Select value={String(perPage)} onValueChange={(v) => setPerPage(Number(v) as HandoutsPerPage)}>
                          <SelectTrigger id={`${id}-per-page`} size="sm">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {PER_PAGE.map((n) => (
                              <SelectItem key={n} value={String(n)}>
                                {n}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>
                    ) : null}
                    <Field label={te.paper} htmlFor={`${id}-paper`}>
                      <Select value={paper} onValueChange={(v) => setPaper(v === 'letter' ? 'letter' : 'a4')}>
                        <SelectTrigger id={`${id}-paper`} size="sm">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="a4">{te.papers.a4}</SelectItem>
                          <SelectItem value="letter">{te.papers.letter}</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                  </div>
                ) : null}
              </>
            ) : null}

            {kind === 'png' || kind === 'jpeg' ? (
              <>
                <Field label={te.slides}>
                  <SegmentedControl
                    options={[
                      { value: 'current', label: te.scopes.current },
                      { value: 'all', label: te.scopes.all },
                    ]}
                    value={scope}
                    onChange={setScope}
                    ariaLabel={te.slides}
                  />
                </Field>
                <Field label={te.size} htmlFor={`${id}-size`}>
                  <Select value={size} onValueChange={(v) => setSize(v as SizeKey)}>
                    <SelectTrigger id={`${id}-size`} size="sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(Object.keys(PICTURE_SIDE) as SizeKey[]).map((key) => (
                        <SelectItem key={key} value={key}>
                          {sizeLabel(key)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              </>
            ) : null}

            {kind === 'mp4' ? (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <Field label={te.quality} htmlFor={`${id}-quality`}>
                    <Select value={quality} onValueChange={(v) => setQuality(v as VideoQuality)}>
                      <SelectTrigger id={`${id}-quality`} size="sm">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {VIDEO_QUALITIES.map((q) => (
                          <SelectItem key={q} value={q}>
                            {te.qualities[q]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field label={te.secondsPerSlide} htmlFor={`${id}-seconds`}>
                    <Input
                      id={`${id}-seconds`}
                      type="number"
                      inputMode="decimal"
                      min={0.5}
                      max={MAX_SECONDS}
                      step={0.5}
                      value={seconds}
                      onChange={(e) => setSeconds(e.target.value)}
                      aria-describedby={`${id}-seconds-hint`}
                      className="h-8"
                    />
                  </Field>
                </div>
                <p id={`${id}-seconds-hint`} className="text-xs text-muted-foreground">
                  {te.secondsHint}
                </p>
              </>
            ) : null}

            {showHidden ? (
              <div className="flex items-center gap-2">
                <Checkbox id={`${id}-hidden`} checked={hidden} onCheckedChange={(v) => setHidden(v === true)} />
                <Label htmlFor={`${id}-hidden`} className="text-sm font-normal">
                  {te.includeHidden}
                </Label>
              </div>
            ) : null}
          </fieldset>

          {running ? (
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                {running.progress === null ? <Loader2 className="size-3.5 motion-safe:animate-spin" aria-hidden="true" /> : null}
                <span id={`${id}-progress-label`}>{running.label}</span>
              </div>
              {running.progress !== null ? <Progress value={running.progress} aria-labelledby={`${id}-progress-label`} /> : null}
            </div>
          ) : null}

          <p role="status" aria-live="polite" className={status ? 'text-xs text-muted-foreground' : 'sr-only'}>
            {status}
          </p>
        </form>

        <DialogFooter>
          {busy ? (
            <Button type="button" variant="outline" onClick={() => abort.current?.abort()}>
              {te.cancel}
            </Button>
          ) : (
            <Button type="button" variant="outline" onClick={() => change(false)}>
              {te.close}
            </Button>
          )}
          <Button type="submit" form={`${id}-form`} disabled={busy || !slides.length} ref={exportButton}>
            {busy ? <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" /> : null}
            {te.export}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      {htmlFor ? (
        <Label htmlFor={htmlFor} className="text-xs font-medium text-muted-foreground">
          {label}
        </Label>
      ) : (
        <div className="text-xs font-medium text-muted-foreground">{label}</div>
      )}
      {children}
    </div>
  );
}
