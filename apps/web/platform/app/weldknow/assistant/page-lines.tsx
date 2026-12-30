/**
 * A page as the reader needs it to answer a question: its text with the lines
 * that change marked, what they say now struck through and what they would say
 * under it. Tables, pictures and live blocks are left out; the page itself is
 * one press away.
 */
import { Fragment, useEffect, useRef, type ReactNode } from 'react';
import type { KnowEdit } from '@weldsuite/app-api-client/schemas/know-assistant';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';

interface StoredBlock {
  type?: string;
  props?: { level?: unknown };
  content?: unknown;
  children?: unknown;
}

export interface PageLine {
  kind: 'heading' | 'item' | 'text';
  depth: number;
  text: string;
}

/** The text of a block's own inline content, as `inline_text` in `content.rs` reads it. */
function inlineText(content: unknown): string {
  if (!Array.isArray(content)) return '';
  return content
    .map((run: { text?: unknown; content?: unknown }) => (typeof run.text === 'string' ? run.text : inlineText(run.content)))
    .join('');
}

function kindOf(type: string | undefined): PageLine['kind'] {
  if (type === 'heading') return 'heading';
  return type?.endsWith('ListItem') ? 'item' : 'text';
}

/** Every line of the page with text in it, in reading order. */
export function pageLines(blocks: unknown, depth = 0): PageLine[] {
  if (!Array.isArray(blocks)) return [];
  return (blocks as StoredBlock[]).flatMap((block) => {
    const text = inlineText(block.content).trim();
    const own: PageLine[] = text ? [{ kind: kindOf(block.type), depth, text }] : [];
    return [...own, ...pageLines(block.children, depth + 1)];
  });
}

/** What a line says now and what it would say. */
export function LineChange({ before, after }: Readonly<{ before: string | null; after: string | null }>) {
  return (
    <div className="space-y-1.5">
      {before ? <del className="block text-muted-foreground">{before}</del> : null}
      {after ? <ins className="block w-fit rounded-md bg-emerald-50 text-emerald-950 dark:bg-emerald-950 dark:text-emerald-50 px-1.5 py-0.5 no-underline">{after}</ins> : null}
    </div>
  );
}

function Marked({ children, first }: Readonly<{ children: ReactNode; first: boolean }>) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const line = ref.current;
    if (!first || !line) return;
    // A page in a card scrolls inside it, so the question above stays in view.
    const card = line.closest('[data-page-card]');
    if (card) card.scrollTop += line.getBoundingClientRect().top - card.getBoundingClientRect().top - card.clientHeight / 3;
    else line.scrollIntoView?.({ block: 'center' });
  }, [first]);
  return (
    <div ref={ref} role="group" aria-label={t.weldknowAssistant.questions.marked} className="-mx-3 my-2 rounded-lg bg-agent-soft px-3 py-2.5 outline-2 outline-agent">
      {children}
    </div>
  );
}

export function PageLines({ blocks, edits }: Readonly<{ blocks: unknown; edits: readonly KnowEdit[] }>) {
  const { t } = useI18n();
  const lines = pageLines(blocks);
  const left = [...edits];
  let marked = 0;
  const body = lines.map((line, index) => {
    const at = left.findIndex((edit) => edit.before?.trim() === line.text);
    const [edit] = at >= 0 ? left.splice(at, 1) : [];
    const content = edit ? <LineChange before={edit.before} after={edit.after} /> : line.text;
    const text =
      line.kind === 'heading' ? (
        <h3 className="pt-4 text-lg font-semibold first:pt-0">{content}</h3>
      ) : (
        <div className={cn('text-[15px] leading-relaxed', line.kind === 'item' && 'flex gap-2.5')} style={{ paddingInlineStart: `${line.depth * 1.25}rem` }}>
          {line.kind === 'item' ? <span aria-hidden="true">•</span> : null}
          <div className="min-w-0">{content}</div>
        </div>
      );
    // The same line can be on a page twice, so its place is its key.
    return edit ? <Marked key={index} first={marked++ === 0}>{text}</Marked> : <Fragment key={index}>{text}</Fragment>;
  });
  return (
    <div className="space-y-2">
      {body}
      {/* New lines, and a line in a table, which is not drawn here. */}
      {left.map((edit) => (
        <Marked key={`${edit.before}:${edit.after}`} first={marked++ === 0}>
          {edit.before ? null : <p className="mb-1 text-[13px] text-muted-foreground">{t.weldknowAssistant.questions.newLine}</p>}
          <LineChange before={edit.before} after={edit.after} />
        </Marked>
      ))}
    </div>
  );
}
