import { useSyncExternalStore } from 'react';
import { effectiveLook, slideBackground, type Color, type ElementNode } from '@weldsuite/slides-engine';
import { useI18n } from '@/lib/i18n/provider';
import { rgbColor } from '../toolbar';
import type { SlidesController } from '../model/slides-controller';
import { ChartSection, DesignFormatSection, PictureSection, TableSection } from './object-sections';
import { CheckRow, Choice, ColorRow, FIELD, NumField, PanelSection, PanelShell } from './panel-ui';

/** Format options of the selection: size and position, fill, line, effects, text, alt text, and the slide's background when nothing is selected. */
export function FormatPanel({ controller: ctl, onReplacePicture }: { controller: SlidesController; onReplacePicture: (id: string) => void }) {
  useSyncExternalStore(ctl.subscribe, ctl.getVersion);
  const { t } = useI18n();
  const tf = t.weldslides.format;
  const els = ctl.selectedElements();
  const ro = ctl.readOnly;
  const single = els.length === 1 ? els[0]! : undefined;

  if (!els.length) return <SlideFormat controller={ctl} />;

  const ids = els.map((e) => e.id);
  const set = (patch: Record<string, unknown>) => ctl.setProps(ids, patch);
  const first = els[0]!;
  // What the shape shows: a placeholder can take its fill from the layout.
  const fill = first.fill ?? (first.type === 'shape' ? effectiveLook(ctl.p, first).fill : undefined);
  const fillNone = !fill || fill.type === 'none';
  const hasLine = !!first.line?.fill && first.line.fill.type !== 'none';
  const shape = els.some((e) => e.type === 'shape');
  const box = (patch: Partial<Pick<ElementNode, 'x' | 'y' | 'w' | 'h' | 'rotation'>>) => {
    if (!single) return;
    ctl.setBoxes([{ id: single.id, x: single.x, y: single.y, w: single.w, h: single.h, rotation: single.rotation, ...patch }]);
  };
  const shadow = first.shadow;

  return (
    <PanelShell title={tf.title} controller={ctl}>
      {single && (
        <PanelSection title={tf.sizePosition}>
          <div className="flex gap-2">
            <NumField label={tf.x} value={single.x} suffix="pt" disabled={ro} onCommit={(x) => box({ x })} />
            <NumField label={tf.y} value={single.y} suffix="pt" disabled={ro} onCommit={(y) => box({ y })} />
          </div>
          <div className="flex gap-2">
            <NumField label={tf.width} value={single.w} min={1} suffix="pt" disabled={ro} onCommit={(w) => box({ w })} />
            <NumField label={tf.height} value={single.h} min={1} suffix="pt" disabled={ro} onCommit={(h) => box({ h })} />
          </div>
          <NumField label={tf.rotation} value={single.rotation ?? 0} min={0} max={360} suffix="°" disabled={ro} onCommit={(rotation) => box({ rotation })} />
        </PanelSection>
      )}

      {els.some((e) => e.type === 'shape' || e.type === 'connector') && (
        <>
          <PanelSection title={tf.fill}>
            <ColorRow
              label={tf.fillColor}
              value={ctl.fillHex(fill)}
              none={fillNone}
              noneLabel={tf.none}
              themeNote={fill?.type === 'solid' && fill.color.scheme ? tf.themeColor : undefined}
              onPick={(hex) => set({ fill: { type: 'solid', color: rgbColor(hex) satisfies Color } })}
              onNone={() => set({ fill: { type: 'none' } })}
            />
          </PanelSection>
          <PanelSection title={tf.line}>
            <ColorRow
              label={tf.lineColor}
              value={hasLine ? ctl.fillHex(first.line?.fill) : undefined}
              none={!hasLine}
              noneLabel={tf.none}
              onPick={(hex) => set({ line: { ...(first.line ?? {}), fill: { type: 'solid', color: rgbColor(hex) }, width: first.line?.width ?? 1 } })}
              onNone={() => set({ line: { ...(first.line ?? {}), fill: { type: 'none' } } })}
            />
            <div className="flex gap-2">
              <NumField label={tf.weight} value={first.line?.width ?? 1} min={0} max={100} step={0.5} suffix="pt" disabled={ro || !hasLine} onCommit={(width) => set({ line: { ...(first.line ?? {}), width } })} />
            </div>
            <Choice
              label={tf.dash}
              value={first.line?.dash ?? 'solid'}
              disabled={ro || !hasLine}
              options={[
                { value: 'solid', label: tf.dashes.solid },
                { value: 'dash', label: tf.dashes.dash },
                { value: 'dot', label: tf.dashes.dot },
              ]}
              onChange={(dash) => set({ line: { ...(first.line ?? {}), dash } })}
            />
          </PanelSection>
        </>
      )}

      <PanelSection title={tf.effects}>
        <CheckRow
          label={tf.shadow}
          checked={!!shadow}
          disabled={ro}
          onChange={(on) => set({ shadow: on ? { kind: 'outer', color: { rgb: '000000', alpha: 0.35 }, blur: 8, dist: 4, dir: 45 } : null })}
        />
        <NumField label={tf.opacity} value={Math.round((first.opacity ?? 1) * 100)} min={0} max={100} suffix="%" disabled={ro} onCommit={(v) => set({ opacity: v >= 100 ? null : v / 100 })} />
      </PanelSection>

      {shape && single?.type === 'shape' && (
        <PanelSection title={tf.text}>
          <Choice
            label={tf.verticalAlign}
            value={single.anchor ?? 'top'}
            disabled={ro}
            options={[
              { value: 'top', label: tf.top },
              { value: 'middle', label: tf.middle },
              { value: 'bottom', label: tf.bottom },
            ]}
            onChange={(anchor) => set({ anchor })}
          />
          <Choice
            label={tf.autofit}
            stacked
            value={single.autofit ?? 'none'}
            disabled={ro}
            options={[
              { value: 'none', label: tf.autofitNone },
              { value: 'shrink', label: tf.autofitShrink },
              { value: 'resize', label: tf.autofitResize },
            ]}
            onChange={(autofit) => set({ autofit })}
          />
          <CheckRow label={tf.wrap} checked={single.wrap !== false} disabled={ro} onChange={(wrap) => set({ wrap })} />
        </PanelSection>
      )}

      {single?.type === 'picture' && <PictureSection controller={ctl} onReplace={onReplacePicture} />}
      {single?.type === 'table' && <TableSection controller={ctl} />}
      {single?.type === 'chart' && <ChartSection controller={ctl} />}

      <PanelSection title={tf.accessibility}>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {tf.name}
          <input className={FIELD} defaultValue={first.name ?? ''} key={`name-${first.id}`} disabled={ro} maxLength={200} onKeyDown={(e) => e.stopPropagation()} onBlur={(e) => e.target.value !== (first.name ?? '') && set({ name: e.target.value || null })} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {tf.altText}
          <textarea
            className={`${FIELD} h-20 resize-none py-1`}
            defaultValue={first.alt ?? ''}
            key={`alt-${first.id}`}
            disabled={ro || !!first.decorative}
            maxLength={1000}
            onKeyDown={(e) => e.stopPropagation()}
            onBlur={(e) => e.target.value !== (first.alt ?? '') && set({ alt: e.target.value || null })}
          />
        </label>
        <CheckRow label={tf.decorative} checked={!!first.decorative} disabled={ro} onChange={(on) => set({ decorative: on || null })} />
      </PanelSection>
    </PanelShell>
  );
}

/** With nothing selected: the open slide's own options. */
function SlideFormat({ controller: ctl }: { controller: SlidesController }) {
  const { t } = useI18n();
  const tf = t.weldslides.format;
  const slide = ctl.slide;
  const ro = ctl.readOnly;
  if (ctl.masterMode) {
    return (
      <PanelShell title={t.weldslides.master.bar} controller={ctl}>
        <DesignFormatSection controller={ctl} />
      </PanelShell>
    );
  }
  if (!slide) return null;
  const hex = ctl.fillHex(slideBackground(ctl.p, slide));
  return (
    <PanelShell title={tf.slideTitle} controller={ctl}>
      <PanelSection title={tf.background}>
        <ColorRow
          label={tf.backgroundColor}
          value={hex}
          none={!slide.background}
          noneLabel={tf.fromLayout}
          onPick={(c) => !ro && ctl.setSlideProps({ background: { type: 'solid', color: rgbColor(c) } })}
          onNone={() => !ro && ctl.setSlideProps({ background: null })}
        />
        <CheckRow label={tf.hideBackgroundGraphics} checked={!!slide.hideMasterShapes} disabled={ro} onChange={(on) => ctl.setSlideProps({ hideMasterShapes: on || null })} />
      </PanelSection>
      <PanelSection title={tf.slideSize}>
        <p className="text-muted-foreground">
          {Math.round(ctl.p.props.width)} × {Math.round(ctl.p.props.height)} pt
        </p>
        <button type="button" className="h-8 rounded-md border px-3 text-sm hover:bg-accent disabled:opacity-50" disabled={ro} onClick={() => ctl.openDialog('slideSize')}>
          {tf.changeSlideSize}
        </button>
      </PanelSection>
    </PanelShell>
  );
}
