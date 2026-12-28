import type { Color } from '@weldsuite/slides-engine';
import { useI18n } from '@/lib/i18n/provider';
import { rgbColor } from '../toolbar';
import { canStack, typeOf, CHART_TYPE_LIST } from '../model/charts';
import { cropSideBox, NO_CROP } from '../model/crop';
import { firstCellProps } from '../model/table-edit';
import type { SlidesController } from '../model/slides-controller';
import { CheckRow, Choice, ColorRow, FIELD, NumField, PanelSection } from './panel-ui';

const btn = 'h-8 touch-manipulation rounded-md border px-3 text-sm hover:bg-accent disabled:opacity-50 [@media(pointer:coarse)]:h-11';

/** Format options of a table: cell fill, borders, alignment, padding, header row, and its rows and columns. */
export function TableSection({ controller: ctl }: { controller: SlidesController }) {
  const { t } = useI18n();
  const tt = t.weldslides.tableTools;
  const tc = t.weldslides.canvasMenu;
  const tf = t.weldslides.format;
  const target = ctl.tableTarget();
  const ro = ctl.readOnly;
  if (!target) return null;
  const cell = firstCellProps(target.data, target.range);
  const borderColor = cell.borders?.top?.color ?? '#000000';
  const borderWidth = cell.borders?.top?.width ?? 1;
  const line = (width: number) => ({ width, color: borderColor });
  return (
    <>
      <PanelSection title={tt.section}>
        <p className="text-xs text-muted-foreground">{tt.noRange}</p>
        <ColorRow
          label={tt.cellFill}
          value={cell.background}
          none={!cell.background}
          noneLabel={tf.none}
          onPick={(hex) => !ro && ctl.formatTableCells({ background: hex })}
          onNone={() => !ro && ctl.formatTableCells({ background: null })}
        />
        <Choice
          label={tf.verticalAlign}
          value={cell.vAlign ?? 'top'}
          disabled={ro}
          options={[
            { value: 'top', label: tf.top },
            { value: 'middle', label: tf.middle },
            { value: 'bottom', label: tf.bottom },
          ]}
          onChange={(vAlign) => ctl.formatTableCells({ vAlign })}
        />
        <NumField label={tt.padding} value={cell.padding ?? 5} min={0} max={40} suffix="pt" disabled={ro} onCommit={(padding) => ctl.formatTableCells({ padding })} />
        <CheckRow label={tt.headerRow} checked={!!target.data.rows[0]?.header} disabled={ro} onChange={(on) => ctl.setTableHeader(on)} />
      </PanelSection>
      <PanelSection title={tt.borders}>
        <ColorRow
          label={tt.borderColor}
          value={borderColor}
          none={false}
          noneLabel={tf.none}
          onPick={(hex) => !ro && ctl.setTableBorders('all', { width: borderWidth || 1, color: hex })}
          onNone={() => !ro && ctl.setTableBorders('all', line(0))}
        />
        <NumField label={tt.borderWeight} value={borderWidth} min={0} max={20} step={0.5} suffix="pt" disabled={ro} onCommit={(w) => ctl.setTableBorders('all', line(w))} />
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btn} disabled={ro} onClick={() => ctl.setTableBorders('all', line(borderWidth || 1))}>
            {tt.borderAll}
          </button>
          <button type="button" className={btn} disabled={ro} onClick={() => ctl.setTableBorders('outer', line(borderWidth || 1))}>
            {tt.borderOuter}
          </button>
          <button type="button" className={btn} disabled={ro} onClick={() => ctl.setTableBorders('all', line(0))}>
            {tt.borderNone}
          </button>
        </div>
      </PanelSection>
      <PanelSection title={tt.rowsColumns}>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={btn} disabled={ro} onClick={() => ctl.insertTableRow('above')}>
            {tc.rowAbove}
          </button>
          <button type="button" className={btn} disabled={ro} onClick={() => ctl.insertTableRow('below')}>
            {tc.rowBelow}
          </button>
          <button type="button" className={btn} disabled={ro} onClick={() => ctl.insertTableCol('left')}>
            {tc.columnLeft}
          </button>
          <button type="button" className={btn} disabled={ro} onClick={() => ctl.insertTableCol('right')}>
            {tc.columnRight}
          </button>
          <button type="button" className={btn} disabled={ro} onClick={() => ctl.deleteTableDims('row')}>
            {tc.deleteRow}
          </button>
          <button type="button" className={btn} disabled={ro} onClick={() => ctl.deleteTableDims('col')}>
            {tc.deleteColumn}
          </button>
          <button type="button" className={btn} disabled={ro || !ctl.canMergeCells()} onClick={() => ctl.mergeTableCells()}>
            {tc.mergeCells}
          </button>
          <button type="button" className={btn} disabled={ro || !ctl.canSplitCell()} onClick={() => ctl.splitTableCell()}>
            {tc.splitCell}
          </button>
        </div>
      </PanelSection>
    </>
  );
}

interface ChartLook {
  title?: string;
  legend?: string;
  stacking?: string;
  xTitle?: string;
  yTitle?: string;
}

/** Format options of a chart: type, title, legend, stacking and axis titles, and its data. */
export function ChartSection({ controller: ctl }: { controller: SlidesController }) {
  const { t } = useI18n();
  const tc = t.weldslides.chart;
  const chart = ctl.selectedChart();
  const ro = ctl.readOnly;
  if (!chart) return null;
  const type = typeOf(chart.value);
  const look = (chart.value as unknown as { chart?: ChartLook }).chart ?? {};
  const id = chart.el.id;
  const text = (label: string, key: 'title' | 'xTitle' | 'yTitle', value: string | undefined) => (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      {label}
      <input className={FIELD} key={`${id}-${key}`} defaultValue={value ?? ''} disabled={ro} maxLength={200} onKeyDown={(e) => e.stopPropagation()} onChange={(e) => ctl.setChartLook(id, { [key]: e.target.value || null })} />
    </label>
  );
  const round = type === 'pie' || type === 'doughnut';
  return (
    <PanelSection title={tc.section}>
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        {tc.type}
        <select className={FIELD} value={type} disabled={ro} onChange={(e) => ctl.setChartLook(id, { type: e.target.value as typeof type })}>
          {CHART_TYPE_LIST.map((c) => (
            <option key={c} value={c}>
              {t.weldslides.chartTypes[c]}
            </option>
          ))}
        </select>
      </label>
      {text(tc.title, 'title', look.title)}
      {!round && text(tc.xTitle, 'xTitle', look.xTitle)}
      {!round && text(tc.yTitle, 'yTitle', look.yTitle)}
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        {tc.legend}
        <select className={FIELD} value={look.legend ?? 'bottom'} disabled={ro} onChange={(e) => ctl.setChartLook(id, { legend: e.target.value as 'none' })}>
          {(['none', 'bottom', 'top', 'left', 'right'] as const).map((l) => (
            <option key={l} value={l}>
              {t.weldslides.legends[l]}
            </option>
          ))}
        </select>
      </label>
      {canStack(type) && (
        <>
          <CheckRow label={tc.stacked} checked={look.stacking === 'stacked'} disabled={ro} onChange={(on) => ctl.setChartLook(id, { stacking: on ? 'stacked' : null })} />
          <CheckRow label={tc.percent} checked={look.stacking === 'percent'} disabled={ro} onChange={(on) => ctl.setChartLook(id, { stacking: on ? 'percent' : null })} />
        </>
      )}
      <button type="button" className={btn} disabled={ro} onClick={() => ctl.openDialog('chartData')}>
        {tc.editData}
      </button>
    </PanelSection>
  );
}

/** Format options of a picture: crop (with numbers, for those who do not drag), transparency, border and replacing it. */
export function PictureSection({ controller: ctl, onReplace }: { controller: SlidesController; onReplace: (id: string) => void }) {
  const { t } = useI18n();
  const tp = t.weldslides.pictureTools;
  const tf = t.weldslides.format;
  const el = ctl.single;
  const ro = ctl.readOnly;
  if (el?.type !== 'picture') return null;
  const crop = el.crop ?? NO_CROP;
  const cropping = ctl.cropping === el.id;
  const hasLine = !!el.line?.fill && el.line.fill.type !== 'none';
  const side = (label: string, key: 'l' | 't' | 'r' | 'b') => (
    <NumField label={label} value={Math.round(crop[key] * 1000) / 10} min={0} max={95} suffix="%" disabled={ro} onCommit={(v) => ctl.setCrop(el.id, cropSideBox({ x: el.x, y: el.y, w: el.w, h: el.h, crop }, key, v))} />
  );
  return (
    <PanelSection title={tf.picture}>
      <button type="button" className={btn} aria-pressed={cropping} disabled={ro} onClick={() => ctl.setCropping(cropping ? null : el.id)}>
        {cropping ? tp.doneCrop : tp.crop}
      </button>
      {cropping && <p className="text-xs text-muted-foreground">{tp.cropHint}</p>}
      <div className="flex gap-2">
        {side(tp.left, 'l')}
        {side(tp.right, 'r')}
      </div>
      <div className="flex gap-2">
        {side(tp.top, 't')}
        {side(tp.bottom, 'b')}
      </div>
      <button type="button" className={btn} disabled={ro || !el.crop} onClick={() => ctl.resetCrop(el.id)}>
        {tp.reset}
      </button>
      <CheckRow label={tf.cropToShape} checked={!!el.mask} disabled={ro} onChange={(mask) => ctl.setProps([el.id], { mask: mask || null })} />
      <NumField label={tp.transparency} value={Math.round((1 - (el.opacity ?? 1)) * 100)} min={0} max={100} suffix="%" disabled={ro} onCommit={(v) => ctl.setProps([el.id], { opacity: v <= 0 ? null : (100 - v) / 100 })} />
      <ColorRow
        label={tp.border}
        value={hasLine ? ctl.fillHex(el.line?.fill) : undefined}
        none={!hasLine}
        noneLabel={tf.none}
        onPick={(hex) => ctl.setProps([el.id], { line: { ...(el.line ?? {}), fill: { type: 'solid', color: rgbColor(hex) satisfies Color }, width: el.line?.width ?? 1 } })}
        onNone={() => ctl.setProps([el.id], { line: null })}
      />
      <NumField label={tf.weight} value={el.line?.width ?? 1} min={0} max={50} step={0.5} suffix="pt" disabled={ro || !hasLine} onCommit={(width) => ctl.setProps([el.id], { line: { ...(el.line ?? {}), width } })} />
      <button type="button" className={btn} disabled={ro} onClick={() => onReplace(el.id)}>
        {tp.replace}
      </button>
    </PanelSection>
  );
}

/** With nothing selected in the master view: the layout's or master's own options. */
export function DesignFormatSection({ controller: ctl }: { controller: SlidesController }) {
  const { t } = useI18n();
  const tf = t.weldslides.format;
  const tm = t.weldslides.master;
  const node = ctl.designId ? ctl.p.nodes.get(ctl.designId) : undefined;
  const ro = ctl.readOnly;
  if (!node || (node.kind !== 'layout' && node.kind !== 'master')) return null;
  return (
    <PanelSection title={tm.background}>
      <ColorRow
        label={tf.backgroundColor}
        value={ctl.fillHex(node.background ?? ctl.openMasterNode()?.background ?? { type: 'solid', color: { scheme: 'bg1' } })}
        none={!node.background}
        noneLabel={node.kind === 'layout' ? tf.fromLayout : tf.none}
        onPick={(c) => !ro && ctl.setDesignBackground({ type: 'solid', color: rgbColor(c) })}
        onNone={() => !ro && ctl.setDesignBackground(null)}
      />
      {node.kind === 'layout' && <CheckRow label={tm.showMaster} checked={node.showMaster !== false} disabled={ro} onChange={(on) => ctl.setDesignProps({ showMaster: on })} />}
    </PanelSection>
  );
}
