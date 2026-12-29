import { Fragment, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { EyeOff, Plus } from 'lucide-react';
import type { SlideNode } from '@weldsuite/slides-engine';
import { SlideView, useSlideDisplay } from '@weldsuite/slides-renderer';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@weldsuite/ui/components/context-menu';
import { PromptDialog } from '@weldsuite/ui/components/prompt-dialog';
import { useI18n } from '@/lib/i18n/provider';
import { useResolveSrc } from './editor-env';
import { DesignStrip } from './design-strip';
import { handleDeckKey, type KeyHooks } from './model/keyboard';
import type { SlidesController } from './model/slides-controller';

/** `data-slot` of the slide list: the clipboard keys work on the selected slides while it has the focus. */
export const SLIDE_LIST = 'slide-list';

/** Thumbnails follow the deck this long after the last change, so typing does not redraw every slide on every key. */
const THUMB_DELAY_MS = 350;

function useDebounced<T>(value: T, ms: number): T {
  const [out, setOut] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setOut(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return out;
}

/** The slides down the left, as thumbnails: select (Shift for a range, Ctrl for several), drag to reorder, sections, hidden marks and who is where. */
export function Filmstrip({ controller: ctl, keyHooks, inSheet }: { controller: SlidesController; keyHooks: KeyHooks; inSheet?: boolean }) {
  useSyncExternalStore(ctl.subscribe, ctl.getVersion);
  return ctl.masterMode ? <DesignStrip controller={ctl} inSheet={inSheet} /> : <SlideStrip controller={ctl} keyHooks={keyHooks} inSheet={inSheet} />;
}

/** The arrow keys in the slide list: the slide before or after, Shift to select along, Ctrl+Shift to move the slides. */
function walkSlides(ctl: SlidesController, e: React.KeyboardEvent): boolean {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return false;
  const dir = e.key === 'ArrowDown' ? 1 : -1;
  if (!e.shiftKey) ctl.stepSlide(dir);
  else if ((e.ctrlKey || e.metaKey) && !ctl.readOnly) ctl.moveSlideBy(dir);
  else {
    const slides = ctl.slides();
    const next = slides[slides.findIndex((s) => s.id === ctl.slideId) + dir];
    if (next) ctl.goToSlide(next.id, { extend: true });
  }
  return true;
}

/** The slide list's other keys, which work on the selected slides; true when it was one. */
function slideListKey(ctl: SlidesController, e: React.KeyboardEvent): boolean {
  const mod = e.ctrlKey || e.metaKey;
  const key = mod && e.key.length === 1 ? `mod+${e.key.toLowerCase()}` : e.key;
  if (key === 'Enter') ctl.returnFocus();
  else if (key === 'mod+a') ctl.selectedSlides = ctl.slides().map((s) => s.id);
  else {
    const edit = ctl.readOnly ? undefined : SLIDE_EDITS[key];
    if (!edit) return false;
    edit(ctl, e.shiftKey);
  }
  return true;
}

const SLIDE_EDITS: Partial<Record<string, (ctl: SlidesController, shift: boolean) => void>> = {
  Delete: (ctl) => ctl.deleteSlides(),
  Backspace: (ctl) => ctl.deleteSlides(),
  'mod+d': (ctl) => ctl.duplicateSlides(),
  'mod+m': (ctl) => ctl.addSlide(),
  'mod+z': (ctl, shift) => (shift ? ctl.redo() : ctl.undo()),
  'mod+y': (ctl) => ctl.redo(),
};

function SlideStrip({ controller: ctl, keyHooks, inSheet }: { controller: SlidesController; keyHooks: KeyHooks; inSheet?: boolean }) {
  useSyncExternalStore(ctl.subscribe, ctl.getVersion);
  const { t, format } = useI18n();
  const tf = t.weldslides.filmstrip;
  const slides = ctl.slides();
  const [drop, setDrop] = useState<string | null | undefined>(undefined);
  const [sectionFor, setSectionFor] = useState<SlideNode | null>(null);
  const thumbVersion = useDebounced(ctl.contentVersion, THUMB_DELAY_MS);
  const canEdit = !ctl.readOnly;
  const list = useRef<HTMLUListElement>(null);

  // The open slide stays in sight while the arrow keys walk the list.
  useEffect(() => {
    if (ctl.slideId) document.getElementById(`slide-${ctl.slideId}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [ctl.slideId]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!walkSlides(ctl, e) && !slideListKey(ctl, e) && !handleDeckKey(ctl, e, keyHooks)) return;
    e.preventDefault();
    ctl.changed();
  };

  const dropIndex = (e: React.DragEvent, slide: SlideNode) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const after = e.clientY > rect.top + rect.height / 2;
    const index = slides.findIndex((s) => s.id === slide.id);
    return after ? (slides[index + 1]?.id ?? null) : slide.id;
  };

  return (
    <nav className={inSheet ? 'flex w-full min-h-0 flex-1 flex-col' : 'hidden w-52 shrink-0 flex-col border-r bg-muted/30 md:flex'} aria-label={tf.label} data-slot="filmstrip">
      <ul
        ref={list}
        data-slot={SLIDE_LIST}
        role="listbox"
        aria-multiselectable
        aria-label={tf.label}
        aria-activedescendant={ctl.slideId ? `slide-${ctl.slideId}` : undefined}
        tabIndex={0}
        onKeyDown={onKeyDown}
        className="min-h-0 flex-1 overflow-y-auto p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(undefined);
        }}
        onDrop={() => setDrop(undefined)}
      >
        {slides.map((slide, i) => {
          const selected = ctl.selectedSlides.includes(slide.id);
          const current = ctl.slideId === slide.id;
          const peers = ctl.peersOnSlide(slide.id);
          const label = ctl.slideLabel(slide);
          return (
            <Fragment key={slide.id}>
              {slide.section !== undefined && (
                <li role="presentation" className="mb-1 mt-2 flex items-center gap-1 text-xs font-medium text-muted-foreground first:mt-0">
                  <span className="truncate" title={slide.section}>
                    {slide.section || tf.untitledSection}
                  </span>
                </li>
              )}
              {drop === slide.id && <li role="presentation" aria-hidden className="-mt-1 mb-1 h-0.5 rounded bg-primary" />}
              {/* The menu works on the selected slides, so opening it on another slide selects that one first. */}
              <ContextMenu
                onOpenChange={(open) => {
                  if (open && !ctl.selectedSlides.includes(slide.id)) ctl.goToSlide(slide.id);
                }}
              >
                <ContextMenuTrigger asChild>
                  <li
                    id={`slide-${slide.id}`}
                    role="option"
                    aria-selected={selected}
                    aria-label={format(tf.slideN, { number: i + 1, title: label === String(i + 1) ? '' : label })}
                    draggable={canEdit}
                    onDragStart={(e) => {
                      if (!selected) ctl.goToSlide(slide.id);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/x-weldslides-slide', slide.id);
                    }}
                    onDragOver={(e) => {
                      if (!e.dataTransfer.types.includes('text/x-weldslides-slide')) return;
                      e.preventDefault();
                      setDrop(dropIndex(e, slide));
                    }}
                    onDrop={(e) => {
                      if (!e.dataTransfer.types.includes('text/x-weldslides-slide')) return;
                      e.preventDefault();
                      const before = dropIndex(e, slide);
                      setDrop(undefined);
                      if (before === null || !ctl.selectedSlides.includes(before)) ctl.moveSlides(ctl.selectedSlides, before);
                    }}
                    onDragEnd={() => setDrop(undefined)}
                    onClick={(e) => {
                      ctl.goToSlide(slide.id, { extend: e.shiftKey, toggle: e.ctrlKey || e.metaKey });
                      // The list keeps the keys, so Delete, Ctrl+D and Ctrl+C work on the slide just clicked. The drawer closes: there the slide gets them.
                      if (inSheet) ctl.returnFocus();
                      else list.current?.focus({ preventScroll: true });
                    }}
                    onKeyDown={(e) => {
                      // The list takes the keys; Space on an option picks it as a click does.
                      if (e.key !== ' ') return;
                      e.preventDefault();
                      e.stopPropagation();
                      ctl.goToSlide(slide.id, { extend: e.shiftKey, toggle: e.ctrlKey || e.metaKey });
                    }}
                    className="mb-3 flex gap-1.5"
                  >
                    <span className="w-4 shrink-0 pt-1 text-right text-xs tabular-nums text-muted-foreground">{i + 1}</span>
                    <span className={`relative block min-w-0 flex-1 cursor-pointer rounded-md ring-offset-1 ring-offset-background ${current ? 'ring-2 ring-primary' : selected ? 'ring-2 ring-primary/50' : 'hover:ring-2 hover:ring-border'}`}>
                      <Thumb controller={ctl} slide={slide} version={thumbVersion} label={label} />
                      {slide.hidden && (
                        <span className="absolute inset-0 flex items-center justify-center rounded-md bg-background/60">
                          <EyeOff className="size-4 text-muted-foreground" aria-label={tf.hidden} />
                        </span>
                      )}
                      {peers.length > 0 && (
                        <span className="absolute -right-1 -top-1 flex -space-x-1">
                          {peers.slice(0, 3).map((peer) => (
                            <span key={peer.clientId} title={peer.name} className="flex size-4 items-center justify-center rounded-full border border-background text-[8px] font-medium text-white" style={{ backgroundColor: peer.color }}>
                              {peer.name.slice(0, 1).toUpperCase()}
                            </span>
                          ))}
                        </span>
                      )}
                    </span>
                  </li>
                </ContextMenuTrigger>
                <ContextMenuContent>
                  {canEdit && (
                    <>
                      <ContextMenuItem onSelect={() => ctl.addSlide()}>{tf.newSlide}</ContextMenuItem>
                      <ContextMenuItem onSelect={() => ctl.duplicateSlides()}>{tf.duplicate}</ContextMenuItem>
                      <ContextMenuItem onSelect={() => ctl.deleteSlides()} disabled={slides.length <= ctl.selectedSlides.length}>
                        {tf.delete}
                      </ContextMenuItem>
                      <ContextMenuSeparator />
                      <ContextMenuItem onSelect={() => ctl.toggleHidden()}>{slide.hidden ? tf.show : tf.hide}</ContextMenuItem>
                      <ContextMenuItem onSelect={() => ctl.openDialog('layouts')}>{tf.layout}</ContextMenuItem>
                      <ContextMenuSeparator />
                      <ContextMenuItem onSelect={() => ctl.moveSlideBy(-1)} disabled={i === 0}>
                        {tf.moveUp}
                      </ContextMenuItem>
                      <ContextMenuItem onSelect={() => ctl.moveSlideBy(1)} disabled={i === slides.length - 1}>
                        {tf.moveDown}
                      </ContextMenuItem>
                      <ContextMenuSeparator />
                      <ContextMenuItem onSelect={() => setSectionFor(slide)}>{slide.section === undefined ? tf.addSection : tf.renameSection}</ContextMenuItem>
                      {slide.section !== undefined && <ContextMenuItem onSelect={() => ctl.setSection(slide.id, null)}>{tf.removeSection}</ContextMenuItem>}
                    </>
                  )}
                </ContextMenuContent>
              </ContextMenu>
            </Fragment>
          );
        })}
        {drop === null && <li role="presentation" aria-hidden className="h-0.5 rounded bg-primary" />}
      </ul>
      {canEdit && (
        <button type="button" onClick={() => ctl.addSlide()} className="flex h-10 shrink-0 items-center justify-center gap-1 border-t text-sm text-muted-foreground hover:bg-accent hover:text-foreground">
          <Plus className="size-4" />
          {tf.newSlide}
        </button>
      )}
      <PromptDialog
        open={!!sectionFor}
        onOpenChange={(open) => !open && setSectionFor(null)}
        title={tf.sectionTitle}
        label={tf.sectionName}
        defaultValue={sectionFor?.section ?? ''}
        onConfirm={(name) => {
          if (sectionFor) ctl.setSection(sectionFor.id, name);
        }}
      />
    </nav>
  );
}

function Thumb({ controller: ctl, slide, version, label }: { controller: SlidesController; slide: SlideNode; version: number; label: string }) {
  const resolveSrc = useResolveSrc();
  const display = useSlideDisplay(ctl.p, slide.id, version, { mode: 'show' });
  return (
    <span className="block overflow-hidden rounded-md bg-white" style={{ contentVisibility: 'auto' }}>
      <SlideView display={display} resolveSrc={resolveSrc} label={label} />
    </span>
  );
}
