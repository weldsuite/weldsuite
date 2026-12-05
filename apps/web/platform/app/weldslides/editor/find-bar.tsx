import { useEffect, useRef, useSyncExternalStore } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { useI18n } from '@/lib/i18n/provider';
import type { SlidesController } from './model/slides-controller';
import { FIELD } from './panels/panel-ui';

/** Find and replace over the text of every slide (and the notes), floating at the top right of the slide area. */
export function FindBar({ controller: ctl }: { controller: SlidesController }) {
  useSyncExternalStore(ctl.subscribe, ctl.getVersion);
  const { t, format } = useI18n();
  const tf = t.weldslides.find;
  const input = useRef<HTMLInputElement>(null);
  const find = ctl.find;
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  if (!find) return null;
  const ro = ctl.readOnly;
  const count = find.matches.length;

  return (
    <div role="search" aria-label={tf.label} className="absolute right-4 top-3 z-10 flex w-80 flex-col gap-2 rounded-lg border bg-popover p-3 text-sm shadow-lg">
      <div className="flex items-center gap-1">
        <input
          ref={input}
          className={FIELD}
          aria-label={tf.find}
          placeholder={tf.find}
          value={find.query}
          onChange={(e) => ctl.setFind({ query: e.target.value })}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') ctl.findStep(e.shiftKey ? -1 : 1);
            if (e.key === 'Escape') {
              ctl.closeFind();
              ctl.returnFocus();
            }
          }}
        />
        <span className="w-16 shrink-0 text-center text-xs tabular-nums text-muted-foreground" aria-live="polite">
          {find.query ? (count ? format(tf.position, { index: find.index + 1, count }) : tf.none) : ''}
        </span>
        <button type="button" aria-label={tf.previous} className="rounded p-1 hover:bg-accent disabled:opacity-40" disabled={!count} onClick={() => ctl.findStep(-1)}>
          <ChevronUp className="size-4" />
        </button>
        <button type="button" aria-label={tf.next} className="rounded p-1 hover:bg-accent disabled:opacity-40" disabled={!count} onClick={() => ctl.findStep(1)}>
          <ChevronDown className="size-4" />
        </button>
        <button
          type="button"
          aria-label={tf.close}
          className="rounded p-1 hover:bg-accent"
          onClick={() => {
            ctl.closeFind();
            ctl.returnFocus();
          }}
        >
          <X className="size-4" />
        </button>
      </div>
      {!ro && (
        <div className="flex items-center gap-1">
          <input className={FIELD} aria-label={tf.replaceWith} placeholder={tf.replaceWith} value={find.replace} onChange={(e) => ctl.setFind({ replace: e.target.value })} onKeyDown={(e) => e.stopPropagation()} />
          <button type="button" className="h-8 shrink-0 rounded-md border px-2 text-xs hover:bg-accent disabled:opacity-40" disabled={!count} onClick={() => ctl.replaceCurrent()}>
            {tf.replace}
          </button>
          <button type="button" className="h-8 shrink-0 rounded-md border px-2 text-xs hover:bg-accent disabled:opacity-40" disabled={!count} onClick={() => ctl.replaceAll()}>
            {tf.replaceAll}
          </button>
        </div>
      )}
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" className="size-3.5 accent-primary" checked={find.matchCase} onChange={(e) => ctl.setFind({ matchCase: e.target.checked })} />
        {tf.matchCase}
      </label>
    </div>
  );
}
