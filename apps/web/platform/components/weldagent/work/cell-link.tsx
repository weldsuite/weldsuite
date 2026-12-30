import type { ReactNode } from 'react';
import type { CellRef } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { fill } from '../visuals/fill';
import { useReplyWork } from './reply-context';
import { useWork } from './work-context';
import { getWorkStrings } from './work-text';

/**
 * A number or name in an answer that is in a spreadsheet: a click shows its
 * cells there. Plain text where the chat has no spreadsheet to point in.
 */
export function CellLink({ at, children }: Readonly<{ at: CellRef; children: ReactNode }>) {
  const t = getWorkStrings();
  const work = useWork();
  const own = useReplyWork();
  const sheet = own ?? (work?.open?.kind === 'sheet' ? work.open : work?.items.find((item) => item.kind === 'sheet'));
  if (!work || !sheet) return <span>{children}</span>;
  return (
    <button
      type="button"
      onClick={() => work.pointAt(sheet, { cells: [at] })}
      title={fill(t.showCells, { cells: at.range })}
      className="inline cursor-pointer rounded-[5px] bg-agent-soft px-1 py-px font-medium text-agent-ink hover:ring-[1.5px] hover:ring-agent"
    >
      {children}
    </button>
  );
}
