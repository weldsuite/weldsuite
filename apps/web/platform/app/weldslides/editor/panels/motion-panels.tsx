import { useSyncExternalStore } from 'react';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { ANIMATIONS, TRANSITIONS, animationPreset, transitionPreset, type EffectClass, type EffectNode, type EffectTrigger } from '@weldsuite/slides-engine';
import { useI18n } from '@/lib/i18n/provider';
import type { SlidesController } from '../model/slides-controller';
import { CheckRow, FIELD, NumField, PanelSection, PanelShell } from './panel-ui';

const TRIGGERS: EffectTrigger[] = ['click', 'withPrevious', 'afterPrevious'];
/** The classes the picker offers (motion paths and media effects are made by import). */
const EFFECT_CLASSES_LIST: EffectClass[] = ['entrance', 'emphasis', 'exit'];

/** The animations of the open slide, in the order they play, and a picker to animate the selected element. */
export function AnimationsPanel({ controller: ctl }: { controller: SlidesController }) {
  useSyncExternalStore(ctl.subscribe, ctl.getVersion);
  const { t } = useI18n();
  const tm = t.weldslides.motion;
  const ro = ctl.readOnly;
  const effects = ctl.effects();
  const target = ctl.single;

  const nameOf = (id: string) => {
    const el = ctl.element(id);
    if (!el) return tm.missingTarget;
    const text = el.type === 'shape' ? ctl.elementText(el).trim().slice(0, 40) : '';
    return el.name || text || (t.weldslides.canvas.elementTypes as Record<string, string>)[el.type] || el.type;
  };

  const add = (cls: EffectClass, preset: string) => {
    if (!target) return;
    const info = animationPreset(cls, preset);
    ctl.addEffect({ target: target.id, class: cls, preset, trigger: 'click', ...(info?.options?.[0] ? { option: info.options[0] } : {}), ...(info ? { duration: info.duration } : {}) });
  };

  return (
    <PanelShell title={tm.animationsTitle} controller={ctl}>
      {!ro && (
        <PanelSection title={tm.addAnimation}>
          {target ? (
            <select
              className={FIELD}
              aria-label={tm.addAnimation}
              value=""
              onChange={(e) => {
                const [cls, preset] = e.target.value.split(':') as [EffectClass, string];
                if (cls && preset) add(cls, preset);
              }}
            >
              <option value="">{tm.choosePreset}</option>
              {EFFECT_CLASSES_LIST.map((cls) => (
                <optgroup key={cls} label={tm.classes[cls]}>
                  {ANIMATIONS.filter((a) => a.class === cls).map((a) => (
                    <option key={`${cls}:${a.preset}`} value={`${cls}:${a.preset}`}>
                      {(tm.animations as Record<string, string>)[a.preset] ?? a.preset}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          ) : (
            <p className="text-muted-foreground">{tm.selectToAnimate}</p>
          )}
        </PanelSection>
      )}
      <PanelSection title={tm.order}>
        {effects.length === 0 && <p className="text-muted-foreground">{tm.noAnimations}</p>}
        <ol className="flex flex-col gap-2">
          {effects.map((effect, i) => (
            <EffectRow key={effect.id} effect={effect} index={i} count={effects.length} name={nameOf(effect.target)} controller={ctl} />
          ))}
        </ol>
      </PanelSection>
    </PanelShell>
  );
}

function EffectRow({ effect, index, count, name, controller: ctl }: { effect: EffectNode; index: number; count: number; name: string; controller: SlidesController }) {
  const { t } = useI18n();
  const tm = t.weldslides.motion;
  const ro = ctl.readOnly;
  const info = animationPreset(effect.class, effect.preset);
  const select = () => ctl.select([effect.target]);
  return (
    <li className="flex flex-col gap-2 rounded-lg border bg-card p-2">
      <div className="flex items-center gap-1">
        <button type="button" className="min-w-0 flex-1 truncate text-left text-sm font-medium hover:underline" onClick={select}>
          {index + 1}. {name}
        </button>
        {!ro && (
          <>
            <button type="button" aria-label={tm.moveEarlier} className="rounded p-1 hover:bg-accent disabled:opacity-40" disabled={index === 0} onClick={() => ctl.moveEffect(effect.id, -1)}>
              <ArrowUp className="size-3.5" />
            </button>
            <button type="button" aria-label={tm.moveLater} className="rounded p-1 hover:bg-accent disabled:opacity-40" disabled={index === count - 1} onClick={() => ctl.moveEffect(effect.id, 1)}>
              <ArrowDown className="size-3.5" />
            </button>
            <button type="button" aria-label={tm.remove} className="rounded p-1 hover:bg-accent" onClick={() => ctl.removeEffect(effect.id)}>
              <Trash2 className="size-3.5" />
            </button>
          </>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {tm.classes[effect.class as 'entrance']} · {(tm.animations as Record<string, string>)[effect.preset] ?? effect.preset}
      </p>
      <select className={FIELD} aria-label={tm.start} disabled={ro} value={effect.trigger} onChange={(e) => ctl.setEffect(effect.id, { trigger: e.target.value })}>
        {TRIGGERS.map((trigger) => (
          <option key={trigger} value={trigger}>
            {tm.triggers[trigger as 'click']}
          </option>
        ))}
      </select>
      {info?.options && (
        <select className={FIELD} aria-label={tm.option} disabled={ro} value={effect.option ?? info.options[0]} onChange={(e) => ctl.setEffect(effect.id, { option: e.target.value })}>
          {info.options.map((o) => (
            <option key={o} value={o}>
              {(tm.options as Record<string, string>)[o] ?? o}
            </option>
          ))}
        </select>
      )}
      <div className="flex gap-2">
        <NumField label={tm.duration} value={(effect.duration ?? info?.duration ?? 500) / 1000} min={0} max={60} step={0.25} suffix="s" disabled={ro} onCommit={(s) => ctl.setEffect(effect.id, { duration: Math.round(s * 1000) })} />
        <NumField label={tm.delay} value={(effect.delay ?? 0) / 1000} min={0} max={60} step={0.25} suffix="s" disabled={ro} onCommit={(s) => ctl.setEffect(effect.id, { delay: Math.round(s * 1000) })} />
      </div>
    </li>
  );
}

/** The transition into the open slide (or the selected slides): a gallery, its option and duration, and when to advance. */
export function TransitionsPanel({ controller: ctl }: { controller: SlidesController }) {
  useSyncExternalStore(ctl.subscribe, ctl.getVersion);
  const { t } = useI18n();
  const tm = t.weldslides.motion;
  const ro = ctl.readOnly;
  const slide = ctl.slide;
  if (!slide) return null;
  const current = slide.transition;
  const preset = current ? transitionPreset(current.type) : undefined;
  const choose = (type: string) => {
    const p = transitionPreset(type);
    ctl.setTransition(type === 'none' ? null : { type, ...(p?.options?.[0] ? { option: p.options[0] } : {}), duration: p?.duration ?? 500 });
  };

  return (
    <PanelShell title={tm.transitionsTitle} controller={ctl}>
      <PanelSection title={tm.transition}>
        <div className="grid grid-cols-2 gap-2">
          {[{ type: 'none' }, ...TRANSITIONS].map((p) => {
            const active = (current?.type ?? 'none') === p.type;
            return (
              <button
                key={p.type}
                type="button"
                aria-pressed={active}
                disabled={ro}
                onClick={() => choose(p.type)}
                className={`h-9 truncate rounded-md border px-2 text-xs hover:bg-accent disabled:opacity-50 ${active ? 'border-primary bg-accent font-medium' : ''}`}
              >
                {(tm.transitions as Record<string, string>)[p.type] ?? p.type}
              </button>
            );
          })}
        </div>
      </PanelSection>
      {current && preset?.options && (
        <PanelSection title={tm.option}>
          <select className={FIELD} aria-label={tm.option} disabled={ro} value={current.option ?? preset.options[0]} onChange={(e) => ctl.setTransition({ ...current, option: e.target.value })}>
            {preset.options.map((o) => (
              <option key={o} value={o}>
                {(tm.options as Record<string, string>)[o] ?? o}
              </option>
            ))}
          </select>
        </PanelSection>
      )}
      {current && (
        <NumField label={tm.duration} value={(current.duration ?? preset?.duration ?? 500) / 1000} min={0} max={30} step={0.25} suffix="s" disabled={ro} onCommit={(s) => ctl.setTransition({ ...current, duration: Math.round(s * 1000) })} />
      )}
      {current && (
        <button type="button" className="h-8 rounded-md border px-3 text-sm hover:bg-accent disabled:opacity-50" disabled={ro} onClick={() => ctl.setTransition(current, ctl.slides().map((s) => s.id))}>
          {tm.applyToAll}
        </button>
      )}
      <PanelSection title={tm.advance}>
        <CheckRow label={tm.onClick} checked={slide.advanceOnClick !== false} disabled={ro} onChange={(on) => ctl.setSlideProps({ advanceOnClick: on ? null : false })} />
        <CheckRow label={tm.afterTime} checked={slide.advanceAfter !== undefined} disabled={ro} onChange={(on) => ctl.setSlideProps({ advanceAfter: on ? 5000 : null })} />
        {slide.advanceAfter !== undefined && (
          <NumField label={tm.afterSeconds} value={slide.advanceAfter / 1000} min={0} max={3600} step={1} suffix="s" disabled={ro} onCommit={(s) => ctl.setSlideProps({ advanceAfter: Math.round(s * 1000) })} />
        )}
      </PanelSection>
    </PanelShell>
  );
}
