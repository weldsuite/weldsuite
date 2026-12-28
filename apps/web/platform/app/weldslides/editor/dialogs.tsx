import { useState, useSyncExternalStore } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { POLL_KINDS, type Poll, type PollKind } from '@weldsuite/slides-engine';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { useI18n } from '@/lib/i18n/provider';
import { useCloseAutoFocus } from '@/app/welddocs/editor/ui';
import { MOD_LABEL, shortcutLabel } from '@/app/welddocs/editor/model/keyboard';
import { AltTextDialog, ChartDataDialog, ChartDialog } from './chart-dialogs';
import { layoutLabel } from './model/design';
import { useEditorEnv } from './editor-env';
import { newMedia, newPoll, newTableFrame, onlineVideo } from './model/shapes';
import type { SlidesController } from './model/slides-controller';
import { FIELD, NumField } from './panels/panel-ui';

/** Slide sizes in points: widescreen, standard, 16:10 and A4. */
const SIZES = [
  { id: 'wide', w: 960, h: 540 },
  { id: 'standard', w: 720, h: 540 },
  { id: 'sixteenTen', w: 864, h: 540 },
  { id: 'a4', w: 842, h: 595 },
] as const;

/** The dialogs the editor opens by name (`controller.dialog`), except publishing and exporting, which the deck page owns. */
export function EditorDialogs({ controller: ctl, pickMedia }: { controller: SlidesController; pickMedia: (accept: string) => Promise<string | null> }) {
  useSyncExternalStore(ctl.subscribe, ctl.getVersion);
  const close = () => ctl.openDialog(null);
  switch (ctl.dialog) {
    case 'shortcuts':
      return <ShortcutsDialog onClose={close} />;
    case 'video':
      return <VideoDialog controller={ctl} onClose={close} pickMedia={pickMedia} />;
    case 'poll':
      return <PollDialog controller={ctl} onClose={close} />;
    case 'table':
      return <TableDialog controller={ctl} onClose={close} />;
    case 'link':
      return <LinkDialog controller={ctl} onClose={close} />;
    case 'slideSize':
      return <SlideSizeDialog controller={ctl} onClose={close} />;
    case 'layouts':
      return <LayoutsDialog controller={ctl} onClose={close} />;
    case 'chart':
      return <ChartDialog controller={ctl} onClose={close} />;
    case 'chartData':
      return <ChartDataDialog controller={ctl} onClose={close} />;
    case 'altText':
      return <AltTextDialog controller={ctl} onClose={close} />;
    default:
      return null;
  }
}

function Shell({ title, description, onClose, children, footer }: { title: string; description?: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  // Typing goes on in the slide: in the first cell of a new table, or on the selected element.
  const onCloseAutoFocus = useCloseAutoFocus();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md" onCloseAutoFocus={onCloseAutoFocus} onKeyDown={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <div className="flex flex-col gap-3 text-sm">{children}</div>
        {footer && <DialogFooter>{footer}</DialogFooter>}
      </DialogContent>
    </Dialog>
  );
}

function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const ts = t.weldslides.shortcuts;
  const rows: [string, string][] = [
    [ts.present, 'F5'],
    [ts.presentCurrent, 'Shift+F5'],
    [ts.newSlide, `${MOD_LABEL}+M`],
    [ts.duplicate, `${MOD_LABEL}+D`],
    [ts.group, `${MOD_LABEL}+G`],
    [ts.ungroup, `${MOD_LABEL}+Shift+G`],
    [ts.bringForward, `${MOD_LABEL}+]`],
    [ts.sendBackward, `${MOD_LABEL}+[`],
    [ts.bold, `${MOD_LABEL}+B`],
    [ts.italic, `${MOD_LABEL}+I`],
    [ts.underline, `${MOD_LABEL}+U`],
    [ts.link, `${MOD_LABEL}+K`],
    [ts.find, `${MOD_LABEL}+F`],
    [ts.undo, `${MOD_LABEL}+Z`],
    [ts.redo, `${MOD_LABEL}+Shift+Z`],
    [ts.editText, 'Enter'],
    [ts.nextElement, 'Tab'],
    [ts.nudge, '← ↑ → ↓'],
    [ts.nudgeMore, 'Shift+← ↑ → ↓'],
    [ts.previousSlide, 'PageUp'],
    [ts.nextSlide, 'PageDown'],
    [ts.deselect, 'Esc'],
  ];
  return (
    <Shell title={ts.title} onClose={onClose}>
      <dl className="grid max-h-[60vh] grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 overflow-y-auto">
        {rows.map(([name, keys]) => (
          <div key={name} className="contents">
            <dt>{name}</dt>
            <dd className="text-right text-muted-foreground">{shortcutLabel(keys)}</dd>
          </div>
        ))}
      </dl>
    </Shell>
  );
}

function VideoDialog({ controller: ctl, onClose, pickMedia }: { controller: SlidesController; onClose: () => void; pickMedia: (accept: string) => Promise<string | null> }) {
  const { t } = useI18n();
  const tv = t.weldslides.video;
  const { uploadMedia } = useEditorEnv();
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const slide = { width: ctl.p.props.width, height: ctl.p.props.height };
  const parsed = url.trim() ? onlineVideo(url) : null;
  const invalid = url.trim() !== '' && !parsed;

  const upload = async () => {
    setBusy(true);
    try {
      const src = await pickMedia('video/*,audio/*');
      if (src) {
        ctl.insert([newMedia(src, 'video', slide)]);
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell
      title={tv.title}
      description={tv.description}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t.common.actions.cancel}
          </Button>
          <Button
            disabled={!parsed}
            onClick={() => {
              if (!parsed) return;
              ctl.insert([newMedia(parsed.src, 'video', slide)]);
              onClose();
            }}
          >
            {tv.insert}
          </Button>
        </>
      }
    >
      <label className="flex flex-col gap-1">
        {tv.link}
        <input className={FIELD} autoFocus value={url} placeholder="https://www.youtube.com/watch?v=…" aria-invalid={invalid} onChange={(e) => setUrl(e.target.value)} />
        {invalid && <span className="text-xs text-destructive">{tv.invalid}</span>}
      </label>
      {uploadMedia && (
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground">{tv.or}</span>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void upload()}>
            {tv.upload}
          </Button>
        </div>
      )}
    </Shell>
  );
}

function PollDialog({ controller: ctl, onClose }: { controller: SlidesController; onClose: () => void }) {
  const { t } = useI18n();
  const tp = t.weldslides.poll;
  const [question, setQuestion] = useState('');
  const [kind, setKind] = useState<PollKind>('single');
  const [options, setOptions] = useState(['', '']);
  const [results, setResults] = useState<'live' | 'afterClose' | 'hidden'>('live');
  const [names, setNames] = useState<'optional' | 'off'>('off');
  const [scale, setScale] = useState({ min: 1, max: 5 });
  const rating = kind === 'rating';
  const cleaned = options.map((o) => o.trim()).filter(Boolean);
  const valid = question.trim() !== '' && (rating || cleaned.length >= 2);

  const insert = () => {
    const poll: Poll = {
      question: question.trim(),
      kind,
      options: rating ? [] : cleaned.map((label, i) => ({ id: `o${i + 1}`, label })),
      ...(rating ? { scale } : {}),
      chart: 'bar',
      results,
      names,
    };
    ctl.insert([newPoll(poll, { width: ctl.p.props.width, height: ctl.p.props.height })]);
    onClose();
  };

  return (
    <Shell
      title={tp.title}
      description={tp.description}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t.common.actions.cancel}
          </Button>
          <Button disabled={!valid} onClick={insert}>
            {tp.insert}
          </Button>
        </>
      }
    >
      <label className="flex flex-col gap-1">
        {tp.question}
        <input className={FIELD} autoFocus value={question} maxLength={300} onChange={(e) => setQuestion(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1">
        {tp.kind}
        <select className={FIELD} value={kind} onChange={(e) => setKind(e.target.value as PollKind)}>
          {POLL_KINDS.map((k) => (
            <option key={k} value={k}>
              {tp.kinds[k]}
            </option>
          ))}
        </select>
      </label>
      {rating ? (
        <div className="flex gap-2">
          <NumField label={tp.scaleMin} value={scale.min} min={0} max={9} onCommit={(min) => setScale((s) => ({ ...s, min: Math.min(min, s.max - 1) }))} />
          <NumField label={tp.scaleMax} value={scale.max} min={2} max={10} onCommit={(max) => setScale((s) => ({ ...s, max: Math.max(max, s.min + 1) }))} />
        </div>
      ) : (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1">{tp.options}</legend>
          {options.map((option, i) => (
            <div key={i} className="flex items-center gap-1">
              <input className={FIELD} aria-label={`${tp.option} ${i + 1}`} value={option} maxLength={120} onChange={(e) => setOptions((list) => list.map((o, j) => (j === i ? e.target.value : o)))} />
              <button type="button" aria-label={tp.removeOption} disabled={options.length <= 2} className="rounded p-1.5 hover:bg-accent disabled:opacity-40" onClick={() => setOptions((list) => list.filter((_, j) => j !== i))}>
                <Trash2 className="size-4" />
              </button>
            </div>
          ))}
          {options.length < 10 && (
            <button type="button" className="flex items-center gap-1 self-start text-sm text-primary" onClick={() => setOptions((list) => [...list, ''])}>
              <Plus className="size-4" />
              {tp.addOption}
            </button>
          )}
        </fieldset>
      )}
      <label className="flex flex-col gap-1">
        {tp.results}
        <select className={FIELD} value={results} onChange={(e) => setResults(e.target.value as typeof results)}>
          <option value="live">{tp.resultsLive}</option>
          <option value="afterClose">{tp.resultsAfterClose}</option>
          <option value="hidden">{tp.resultsHidden}</option>
        </select>
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" className="size-4 accent-primary" checked={names === 'optional'} onChange={(e) => setNames(e.target.checked ? 'optional' : 'off')} />
        {tp.allowNames}
      </label>
    </Shell>
  );
}

function TableDialog({ controller: ctl, onClose }: { controller: SlidesController; onClose: () => void }) {
  const { t } = useI18n();
  const tt = t.weldslides.table;
  const [rows, setRows] = useState(3);
  const [cols, setCols] = useState(3);
  return (
    <Shell
      title={tt.title}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t.common.actions.cancel}
          </Button>
          <Button
            onClick={() => {
              ctl.insertTable(newTableFrame(rows, cols, { width: ctl.p.props.width, height: ctl.p.props.height }), rows, cols);
              onClose();
            }}
          >
            {tt.insert}
          </Button>
        </>
      }
    >
      <div className="flex gap-2">
        <NumField label={tt.rows} value={rows} min={1} max={20} onCommit={setRows} />
        <NumField label={tt.columns} value={cols} min={1} max={12} onCommit={setCols} />
      </div>
    </Shell>
  );
}

/** Where a link may go: a web or mail address, or another slide of the deck. */
function linkTarget(value: string): string | null {
  const v = value.trim();
  if (/^https:\/\/\S+$/i.test(v) || /^mailto:\S+$/i.test(v)) return v;
  if (/^(next|prev|first|last)$/.test(v) || /^slide:\S+$/.test(v)) return v;
  if (/^[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(v)) return `https://${v}`;
  return null;
}

function LinkDialog({ controller: ctl, onClose }: { controller: SlidesController; onClose: () => void }) {
  const { t } = useI18n();
  const tl = t.weldslides.link;
  const existing = ctl.single?.link ?? '';
  const [value, setValue] = useState(existing);
  const target = linkTarget(value);
  const invalid = value.trim() !== '' && !target;
  return (
    <Shell
      title={tl.title}
      description={tl.description}
      onClose={onClose}
      footer={
        <>
          {existing && (
            <Button
              variant="ghost"
              className="mr-auto"
              onClick={() => {
                ctl.setLink(null);
                onClose();
              }}
            >
              {tl.remove}
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            {t.common.actions.cancel}
          </Button>
          <Button
            disabled={!target}
            onClick={() => {
              ctl.setLink(target);
              onClose();
            }}
          >
            {tl.apply}
          </Button>
        </>
      }
    >
      <label className="flex flex-col gap-1">
        {tl.address}
        <input
          className={FIELD}
          autoFocus
          value={value}
          placeholder="https://"
          aria-invalid={invalid}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && target) {
              ctl.setLink(target);
              onClose();
            }
          }}
        />
        {invalid && <span className="text-xs text-destructive">{tl.invalid}</span>}
      </label>
      <div className="flex flex-wrap gap-1">
        {(['next', 'prev', 'first', 'last'] as const).map((k) => (
          <Button key={k} variant="outline" size="sm" onClick={() => setValue(k)}>
            {tl.jumps[k]}
          </Button>
        ))}
      </div>
    </Shell>
  );
}

function SlideSizeDialog({ controller: ctl, onClose }: { controller: SlidesController; onClose: () => void }) {
  const { t } = useI18n();
  const ts = t.weldslides.slideSize;
  const [w, setW] = useState(Math.round(ctl.p.props.width));
  const [h, setH] = useState(Math.round(ctl.p.props.height));
  return (
    <Shell
      title={ts.title}
      description={ts.description}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t.common.actions.cancel}
          </Button>
          <Button
            onClick={() => {
              ctl.setDeckProps({ width: w, height: h });
              onClose();
            }}
          >
            {ts.apply}
          </Button>
        </>
      }
    >
      <div className="flex flex-wrap gap-2">
        {SIZES.map((s) => (
          <Button key={s.id} variant={s.w === w && s.h === h ? 'default' : 'outline'} size="sm" onClick={() => (setW(s.w), setH(s.h))}>
            {ts.sizes[s.id]}
          </Button>
        ))}
      </div>
      <div className="flex gap-2">
        <NumField label={ts.width} value={w} min={72} max={4000} suffix="pt" onCommit={setW} />
        <NumField label={ts.height} value={h} min={72} max={4000} suffix="pt" onCommit={setH} />
      </div>
    </Shell>
  );
}

function LayoutsDialog({ controller: ctl, onClose }: { controller: SlidesController; onClose: () => void }) {
  const { t } = useI18n();
  const tl = t.weldslides.layouts;
  const master = ctl.p.masters()[0];
  const layouts = master ? ctl.p.layouts(master.id) : [];
  const currentLayout = ctl.slide?.layout;
  const [chosen, setChosen] = useState(currentLayout ?? layouts[0]?.id ?? '');
  return (
    <Shell
      title={tl.title}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t.common.actions.cancel}
          </Button>
          <Button
            variant="outline"
            disabled={!chosen}
            onClick={() => {
              ctl.addSlide(chosen);
              onClose();
            }}
          >
            {tl.addSlide}
          </Button>
          <Button
            disabled={!chosen || ctl.readOnly}
            onClick={() => {
              ctl.setLayout(chosen);
              onClose();
            }}
          >
            {tl.apply}
          </Button>
        </>
      }
    >
      <ul role="radiogroup" aria-label={tl.title} className="grid max-h-[50vh] grid-cols-2 gap-2 overflow-y-auto">
        {layouts.map((layout) => (
          <li key={layout.id}>
            <button
              type="button"
              role="radio"
              aria-checked={chosen === layout.id}
              onClick={() => setChosen(layout.id)}
              className={`flex w-full flex-col gap-1 rounded-lg border p-2 text-left text-sm hover:bg-accent ${chosen === layout.id ? 'border-primary bg-accent' : ''}`}
            >
              <span className="truncate font-medium">{layoutLabel(layout, t.weldslides.layoutTypes, tl.title)}</span>
              {layout.id === currentLayout && <span className="text-xs text-muted-foreground">{tl.current}</span>}
            </button>
          </li>
        ))}
      </ul>
    </Shell>
  );
}
