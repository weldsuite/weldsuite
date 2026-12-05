import { useSyncExternalStore } from 'react';
import { notesStoryId } from '@weldsuite/slides-engine';
import { useI18n } from '@/lib/i18n/provider';

/** The speaker notes of the open slide, under it. Edits go in as the smallest text change, so two people typing in the notes merge by character. */
export function NotesPane({ controller: ctl }: { controller: import('./model/slides-controller').SlidesController }) {
  useSyncExternalStore(ctl.subscribe, ctl.getVersion);
  const { t } = useI18n();
  const tn = t.weldslides.notes;
  const slide = ctl.slide;
  if (!slide) return null;
  const story = notesStoryId(slide.id);
  const exists = ctl.p.text.stories.has(story);
  return (
    <div className="shrink-0 border-t bg-background" data-slot="notes-pane">
      <label htmlFor="slide-notes" className="sr-only">
        {tn.label}
      </label>
      <textarea
        id="slide-notes"
        key={slide.id}
        className="block h-24 w-full resize-y bg-transparent px-4 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:bg-muted/30 disabled:opacity-60"
        placeholder={tn.placeholder}
        readOnly={ctl.readOnly || !exists}
        value={ctl.storyText(story)}
        onChange={(e) => ctl.replaceStoryText(story, e.target.value)}
        // Keys here are the notes' own: undo, delete and the shortcuts of the slide must not fire.
        onKeyDown={(e) => e.stopPropagation()}
      />
    </div>
  );
}
