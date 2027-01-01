import { useRef, type ReactNode } from 'react';
import { Plus, Upload } from 'lucide-react';
import { ScrollFade } from '@/components/shared/scroll-fade';

/** Both cards are built alike: an icon and one line in a tile, the name under it. */
const TILE = 'flex flex-col items-center justify-center gap-1 rounded-lg border bg-background px-2 text-center transition group-hover:border-primary';
const ICON = 'size-8 text-muted-foreground transition group-hover:text-primary';

/**
 * The strip above WeldDocs', WeldSheets', WeldBoard's and WeldSlides' lists:
 * start a blank file, import one, or start from a template.
 */
export function NewFileStrip({
  title,
  titleHidden = false,
  blankLabel,
  blankHint,
  importLabel,
  importHint,
  accept,
  onBlank,
  onImport,
  wide = false,
  children,
}: Readonly<{
  title: string;
  /** Leaves the title out of sight; the strip keeps it as its name for screen readers. */
  titleHidden?: boolean;
  blankLabel: string;
  /** One line under the blank file's icon, as the import card has its file types. */
  blankHint?: string;
  importLabel: string;
  /** The file types it takes (".docx, .md, .txt or .html"). */
  importHint: string;
  accept: string;
  onBlank: () => void;
  onImport: (file: File | undefined) => void;
  /** 16:9 tiles instead of 4:3, to line up with slide-shaped cards in `children`. */
  wide?: boolean;
  /** More cards after the two, in the same row (the templates), each `w-44 shrink-0`. */
  children?: ReactNode;
}>) {
  const fileInput = useRef<HTMLInputElement>(null);
  const tile = `${TILE} ${wide ? 'aspect-video' : 'aspect-[4/3]'}`;
  return (
    <section className="border-b bg-muted/40" aria-label={title}>
      <div className="flex w-full flex-col gap-3 px-4 py-6">
        {!titleHidden && <h2 className="text-sm font-medium text-muted-foreground">{title}</h2>}
        {/* Fades at the edge where more templates are, with an arrow to them. */}
        <ScrollFade outerClassName="items-start" className="items-start gap-4 pb-1">
          <button type="button" onClick={onBlank} className="group flex w-44 shrink-0 flex-col items-stretch gap-1.5 text-left">
            <span className={tile}>
              <Plus className={ICON} />
              {blankHint && <span className="text-xs text-muted-foreground">{blankHint}</span>}
            </span>
            <span className="text-sm font-medium">{blankLabel}</span>
          </button>
          <button type="button" onClick={() => fileInput.current?.click()} className="group flex w-44 shrink-0 flex-col items-stretch gap-1.5 text-left">
            <span className={tile}>
              <Upload className={ICON} />
              <span className="text-xs text-muted-foreground">{importHint}</span>
            </span>
            <span className="text-sm font-medium">{importLabel}</span>
          </button>
          {children}
        </ScrollFade>
        <input
          ref={fileInput}
          type="file"
          accept={accept}
          className="hidden"
          onChange={(e) => {
            onImport(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>
    </section>
  );
}
