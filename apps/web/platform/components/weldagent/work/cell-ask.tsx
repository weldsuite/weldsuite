import { useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { ArrowUp } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import type { SheetController } from '@/app/weldsheets/editor/model/sheet-controller';
import { whereOf } from '@/app/weldsheets/sheet/sheet-agent-context';
import { fill } from '../visuals/fill';
import { useWork } from './work-context';
import { getWorkStrings } from './work-text';

/**
 * Beside the cells picked while the agent leads: ask about them right there.
 * Never takes the focus by itself, so typing still edits the cell.
 */
export function CellAsk({ controller }: Readonly<{ controller: SheetController }>) {
  useSyncExternalStore(controller.subscribe, controller.getVersion);
  const chat = useWork()?.chat;
  /** Selections that ask for nothing: the one the sheet opened with, and the last one asked about. */
  const [done, setDone] = useState(controller.selection);
  const opened = useRef(controller.selection);
  const { selection } = whereOf(controller);
  const { selection: picked } = controller;
  if (!chat || !selection || controller.editing || picked === done || picked === opened.current) return null;
  return (
    <AskForm
      key={selection}
      cells={selection}
      busy={chat.busy}
      onAsk={(text) => {
        chat.send(`${selection}: ${text}`);
        setDone(picked);
      }}
      onLeave={() => setDone(picked)}
    />
  );
}

function AskForm({ cells, busy, onAsk, onLeave }: Readonly<{ cells: string; busy: boolean; onAsk: (text: string) => void; onLeave: () => void }>) {
  const t = getWorkStrings();
  const [text, setText] = useState('');
  const label = fill(t.askCells, { cells });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!busy && text.trim()) onAsk(text.trim());
  };
  return (
    <form
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onLeave();
      }}
      className="flex items-center gap-1 rounded-xl border bg-popover p-1.5 shadow-lg"
      data-testid="work-cell-ask"
    >
      <input
        value={text}
        onChange={(event) => setText(event.target.value)}
        aria-label={label}
        placeholder={label}
        className="h-8 min-w-0 flex-1 bg-transparent px-2 text-sm outline-none placeholder:text-muted-foreground"
      />
      <Button type="submit" size="icon" className="size-8 shrink-0 rounded-lg" disabled={busy || !text.trim()} aria-label={t.send}>
        <ArrowUp className="size-4" />
      </Button>
    </form>
  );
}
