/**
 * The editing canvas: the document's blocks in order, on the document's own
 * background. Top-level blocks are reordered by dragging their handle (mouse,
 * touch or keyboard, through the library's `SortableList`) or with the move
 * buttons that appear on the selected block; blocks inside columns move with
 * the buttons. A block is selected by clicking it or with Enter or Space; on
 * a selected block Alt+Up and Alt+Down move it and Delete removes it.
 */

import type { KeyboardEvent, ReactNode } from 'react';
import { ArrowDown, ArrowUp, Copy, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from '@weldsuite/i18n/client';
import type { BoundBlock, BoundBlockType, BoundDocument, BoundNestedBlock } from '@weldsuite/app-api-client/schemas/bound';
import { BOUND_NESTED_BLOCK_TYPES } from '@weldsuite/app-api-client/schemas/bound';
import { Button } from '@weldsuite/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { SortableList } from '@weldsuite/ui/components/sortable-list';
import { cn } from '@weldsuite/ui/lib/utils';
import { blockIcon } from './block-meta';
import { BlockPreview } from './block-preview';
import { canMoveBlock, canAddBlocks } from './document-ops';
import { htmlToText } from './sanitize';

export interface CanvasActions {
  move: (id: string, step: -1 | 1) => void;
  duplicate: (id: string) => void;
  remove: (id: string) => void;
  addToColumn: (parentId: string, column: number, type: BoundBlockType) => void;
}

interface BlockCanvasProps {
  doc: BoundDocument;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onReorder: (blocks: BoundBlock[]) => void;
  actions: CanvasActions;
  readOnly?: boolean;
  className?: string;
}

/** A short description of a block for assistive technology and drag handles: "Heading: Welcome". */
export function useBlockSummary() {
  const t = useTranslations();
  return (block: BoundBlock | BoundNestedBlock): string => {
    const label = t(`weldbound.editor.blocks.${block.type}`);
    let detail = '';
    if (block.type === 'heading') detail = block.props.text;
    else if (block.type === 'text') detail = htmlToText(block.props.html);
    else if (block.type === 'button') detail = block.props.label;
    return detail ? `${label}: ${detail.slice(0, 60)}` : label;
  };
}

function BlockActions({
  doc,
  id,
  actions,
}: Readonly<{ doc: BoundDocument; id: string; actions: CanvasActions }>) {
  const t = useTranslations();
  return (
    <div role="toolbar" aria-label={t('weldbound.editor.blockActions')} className="flex items-center gap-1 rounded-md border bg-background p-0.5 shadow-sm">
      <Button type="button" variant="ghost" size="icon-xs" disabled={!canMoveBlock(doc, id, -1)} onClick={() => actions.move(id, -1)} aria-label={t('weldbound.editor.moveUp')} title={t('weldbound.editor.moveUp')}>
        <ArrowUp aria-hidden />
      </Button>
      <Button type="button" variant="ghost" size="icon-xs" disabled={!canMoveBlock(doc, id, 1)} onClick={() => actions.move(id, 1)} aria-label={t('weldbound.editor.moveDown')} title={t('weldbound.editor.moveDown')}>
        <ArrowDown aria-hidden />
      </Button>
      <Button type="button" variant="ghost" size="icon-xs" disabled={!canAddBlocks(doc)} onClick={() => actions.duplicate(id)} aria-label={t('weldbound.editor.duplicate')} title={t('weldbound.editor.duplicate')}>
        <Copy aria-hidden />
      </Button>
      <Button type="button" variant="ghost" size="icon-xs" className="text-destructive hover:text-destructive" onClick={() => actions.remove(id)} aria-label={t('weldbound.editor.delete')} title={t('weldbound.editor.delete')}>
        <Trash2 aria-hidden />
      </Button>
    </div>
  );
}

/** The selectable frame around a block: focusable, with the keyboard shortcuts. */
function Selectable({
  id,
  selected,
  label,
  readOnly,
  onSelect,
  actions,
  children,
  toolbar,
}: Readonly<{
  id: string;
  selected: boolean;
  label: string;
  readOnly: boolean;
  onSelect: (id: string) => void;
  actions: CanvasActions;
  children: ReactNode;
  toolbar: ReactNode;
}>) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Only the frame itself: keys typed in something inside it are not ours.
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onSelect(id);
    } else if (!readOnly && event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      actions.move(id, event.key === 'ArrowUp' ? -1 : 1);
    } else if (!readOnly && (event.key === 'Delete' || event.key === 'Backspace')) {
      event.preventDefault();
      actions.remove(id);
    }
  };

  return (
    // A selectable frame: Enter or Space selects it, Alt+Arrow moves it, Delete removes it (onKeyDown), so it is a focus stop on purpose.
    /* eslint-disable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */
    <div
      role="group"
      tabIndex={0}
      aria-current={selected ? 'true' : undefined}
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        onSelect(id);
      }}
      onKeyDown={onKeyDown}
      className={cn(
        'relative cursor-pointer rounded outline-none ring-offset-2 ring-offset-white transition-shadow hover:ring-2 hover:ring-primary/30 focus-visible:ring-2 focus-visible:ring-primary',
        selected && 'ring-2 ring-primary hover:ring-primary',
      )}
    >
      {/* eslint-enable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
      {selected && !readOnly && <div className="absolute -top-3 right-2 z-20">{toolbar}</div>}
      {children}
    </div>
  );
}

export function BlockCanvas({ doc, selectedId, onSelect, onReorder, actions, readOnly = false, className }: Readonly<BlockCanvasProps>) {
  const t = useTranslations();
  const summarize = useBlockSummary();
  const { settings } = doc;

  const renderNested = (nested: BoundNestedBlock) => (
    <Selectable
      key={nested.id}
      id={nested.id}
      selected={selectedId === nested.id}
      label={summarize(nested)}
      readOnly={readOnly}
      onSelect={onSelect}
      actions={actions}
      toolbar={<BlockActions doc={doc} id={nested.id} actions={actions} />}
    >
      <div className="p-1">
        <BlockPreview block={nested} settings={settings} />
      </div>
    </Selectable>
  );

  const renderColumns = (block: Extract<BoundBlock, { type: 'columns' }>) => (
    <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${block.props.columns.length}, minmax(0, 1fr))` }}>
      {block.props.columns.map((column, columnIndex) => (
        <div key={columnIndex} className="min-w-0 space-y-2 rounded border border-dashed border-neutral-300 p-2">
          {column.blocks.map(renderNested)}
          {!readOnly && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={!canAddBlocks(doc)}
                  className="w-full text-neutral-600"
                  onClick={(event) => event.stopPropagation()}
                  aria-label={t('weldbound.editor.addToColumn', { column: columnIndex + 1 })}
                >
                  <Plus aria-hidden />
                  {t('weldbound.editor.addBlock')}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                {BOUND_NESTED_BLOCK_TYPES.map((type) => {
                  const Icon = blockIcon(type);
                  return (
                    <DropdownMenuItem key={type} onSelect={() => actions.addToColumn(block.id, columnIndex, type)}>
                      <Icon aria-hidden />
                      {t(`weldbound.editor.blocks.${type}`)}
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      ))}
    </div>
  );

  return (
    <div
      role="presentation"
      className={cn('rounded-lg p-3 sm:p-6', className)}
      style={{ background: settings.backgroundColor }}
      onClick={() => onSelect(null)}
    >
      <div
        role="presentation"
        className="mx-auto rounded-sm p-3 shadow-sm"
        style={{ background: settings.contentBackground, maxWidth: settings.contentWidth }}
        onClick={(event) => event.stopPropagation()}
      >
        {doc.blocks.length === 0 ? (
          <p className="rounded border border-dashed border-neutral-300 p-8 text-center text-sm text-neutral-500">
            {t('weldbound.editor.emptyCanvas')}
          </p>
        ) : (
          <SortableList
            items={doc.blocks}
            getId={(block) => block.id}
            onReorder={onReorder}
            disabled={readOnly}
            handleLabel={(block, index) =>
              t('weldbound.editor.dragHandle', { block: summarize(block), position: index + 1, total: doc.blocks.length })
            }
            className="space-y-3"
            itemClassName="border-transparent bg-transparent p-1 shadow-none hover:border-border"
            renderItem={(block) => (
              <Selectable
                id={block.id}
                selected={selectedId === block.id}
                label={summarize(block)}
                readOnly={readOnly}
                onSelect={onSelect}
                actions={actions}
                toolbar={<BlockActions doc={doc} id={block.id} actions={actions} />}
              >
                <div className="p-1">
                  {block.type === 'columns' ? renderColumns(block) : <BlockPreview block={block} settings={settings} />}
                </div>
              </Selectable>
            )}
          />
        )}
        <div className="mt-4 rounded border border-dashed border-neutral-300 p-3 text-center text-xs text-neutral-500">
          {t('weldbound.editor.mandatoryFooter')}
        </div>
      </div>
    </div>
  );
}
