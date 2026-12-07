/**
 * The WeldBound block editor, shared by the template editor and the campaign
 * wizard: a palette, a canvas (with drag and drop and move buttons), an
 * inspector for the selected block or the document's settings, and a preview
 * of the real render. It is controlled: the owner holds the document and
 * decides when to save it (`onChange` fires on every edit).
 */

import { useCallback, useMemo, useState } from 'react';
import { Settings2 } from 'lucide-react';
import { useTranslations } from '@weldsuite/i18n/client';
import type { BoundBlock, BoundBlockType, BoundDocument, BoundDocumentSettings } from '@weldsuite/app-api-client/schemas/bound';
import { Button } from '@weldsuite/ui/components/button';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { SegmentedControl } from '@weldsuite/ui/components/segmented-control';
import { cn } from '@weldsuite/ui/lib/utils';
import { BlockCanvas, useBlockSummary, type CanvasActions } from './block-canvas';
import { BlockInspector } from './block-inspector';
import { BlockPalette } from './block-palette';
import {
  BOUND_MAX_BLOCKS,
  blockIdOfIssue,
  canAddBlocks,
  countBlocks,
  createBlock,
  duplicateBlock,
  findBlock,
  insertBlock,
  moveBlockBy,
  removeBlock,
  setColumnCount,
  updateBlockProps,
  updateSettings,
  validateDocument,
  type BlockTarget,
} from './document-ops';
import { PreviewPane } from './preview-pane';

type View = 'edit' | 'preview';

interface BlockEditorProps {
  document: BoundDocument;
  onChange: (document: BoundDocument) => void;
  readOnly?: boolean;
  /** Used by the preview (`{{ campaign.subject }}` and the preheader). */
  subject?: string;
  preheader?: string;
  className?: string;
}

export function BlockEditor({ document: doc, onChange, readOnly = false, subject, preheader, className }: Readonly<BlockEditorProps>) {
  const t = useTranslations();
  const summarize = useBlockSummary();
  const [view, setView] = useState<View>('edit');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');

  const issues = useMemo(() => validateDocument(doc), [doc]);
  const total = countBlocks(doc);
  const selected = selectedId ? (findBlock(doc, selectedId)?.block ?? null) : null;

  const announceMove = useCallback(
    (next: BoundDocument, id: string) => {
      const location = findBlock(next, id);
      if (!location) return;
      let size = next.blocks.length;
      if (location.parentId !== null) {
        const parent = next.blocks.find((block) => block.id === location.parentId);
        size = parent?.type === 'columns' ? (parent.props.columns[location.column ?? 0]?.blocks.length ?? 0) : 0;
      }
      setAnnouncement(t('weldbound.editor.moved', { block: summarize(location.block), position: location.index + 1, total: size }));
    },
    [summarize, t],
  );

  const add = useCallback(
    (type: BoundBlockType) => {
      if (readOnly || !canAddBlocks(doc)) return;
      const block = createBlock(type);
      // After the selected block (or the column block holding it); at the end when nothing is selected.
      const location = selectedId ? findBlock(doc, selectedId) : null;
      let index = doc.blocks.length;
      if (location) {
        const topId = location.parentId ?? location.block.id;
        index = doc.blocks.findIndex((candidate) => candidate.id === topId) + 1;
      }
      onChange(insertBlock(doc, block, { parentId: null, index }));
      setSelectedId(block.id);
      setAnnouncement(t('weldbound.editor.added', { block: t(`weldbound.editor.blocks.${type}`) }));
    },
    [doc, onChange, readOnly, selectedId, t],
  );

  const actions = useMemo<CanvasActions>(
    () => ({
      move: (id, step) => {
        const next = moveBlockBy(doc, id, step);
        if (next === doc) return;
        onChange(next);
        announceMove(next, id);
      },
      duplicate: (id) => {
        const result = duplicateBlock(doc, id);
        if (!result.newId) return;
        onChange(result.doc);
        setSelectedId(result.newId);
        setAnnouncement(t('weldbound.editor.duplicated'));
      },
      remove: (id) => {
        const location = findBlock(doc, id);
        if (!location) return;
        onChange(removeBlock(doc, id));
        setSelectedId(null);
        setAnnouncement(t('weldbound.editor.removed', { block: summarize(location.block) }));
      },
      addToColumn: (parentId, column, type) => {
        const parent = doc.blocks.find((block) => block.id === parentId);
        if (parent?.type !== 'columns') return;
        const block = createBlock(type);
        const target: BlockTarget = { parentId, column, index: parent.props.columns[column]?.blocks.length ?? 0 };
        onChange(insertBlock(doc, block, target));
        setSelectedId(block.id);
      },
    }),
    [announceMove, doc, onChange, summarize, t],
  );

  const reorder = useCallback(
    (blocks: BoundBlock[]) => {
      onChange({ ...doc, blocks });
      const moved = blocks.find((block, index) => doc.blocks[index]?.id !== block.id);
      if (moved) announceMove({ ...doc, blocks }, moved.id);
    },
    [announceMove, doc, onChange],
  );

  const patchBlock = useCallback((id: string, patch: Record<string, unknown>) => onChange(updateBlockProps(doc, id, patch)), [doc, onChange]);
  const patchSettings = useCallback((patch: Partial<BoundDocumentSettings>) => onChange(updateSettings(doc, patch)), [doc, onChange]);

  const firstIssueBlock = issues.length > 0 ? blockIdOfIssue(doc, issues[0]) : null;
  const atLimit = !canAddBlocks(doc);

  return (
    <div className={cn('flex min-h-0 flex-col gap-3', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl
          ariaLabel={t('weldbound.editor.view')}
          value={view}
          onChange={setView}
          options={[
            { value: 'edit', label: t('weldbound.editor.viewEdit') },
            { value: 'preview', label: t('weldbound.editor.viewPreview') },
          ]}
        />
        <div className="flex items-center gap-3">
          <span className={cn('text-sm tabular-nums', atLimit ? 'font-medium text-destructive' : 'text-muted-foreground')}>
            {t('weldbound.editor.blockCount', { count: total, max: BOUND_MAX_BLOCKS })}
          </span>
          {view === 'edit' && selectedId && (
            <Button type="button" variant="outline" size="sm" onClick={() => setSelectedId(null)}>
              <Settings2 aria-hidden />
              {t('weldbound.editor.settings.open')}
            </Button>
          )}
        </div>
      </div>

      {atLimit && <InfoBanner variant="warning">{t('weldbound.editor.limitReached', { max: BOUND_MAX_BLOCKS })}</InfoBanner>}
      {issues.length > 0 && (
        <InfoBanner
          variant="danger"
          title={t('weldbound.editor.issues', { count: issues.length })}
          action={
            firstIssueBlock ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setView('edit');
                  setSelectedId(firstIssueBlock);
                }}
              >
                {t('weldbound.editor.showIssue')}
              </Button>
            ) : undefined
          }
        >
          {issues[0].message} ({issues[0].path})
        </InfoBanner>
      )}

      {view === 'preview' ? (
        <PreviewPane document={doc} subject={subject} preheader={preheader} invalid={issues.length > 0} className="min-h-0 flex-1" />
      ) : (
        <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[13rem_minmax(0,1fr)_21rem] lg:grid-rows-[minmax(0,1fr)]">
          <BlockPalette onAdd={add} disabled={readOnly || atLimit} className="lg:overflow-y-auto" />
          <div className="min-w-0 lg:overflow-y-auto">
            <BlockCanvas doc={doc} selectedId={selectedId} onSelect={setSelectedId} onReorder={reorder} actions={actions} readOnly={readOnly} />
          </div>
          <div className="rounded-lg border bg-card p-4 lg:overflow-y-auto">
            <BlockInspector
              block={selected}
              settings={doc.settings}
              readOnly={readOnly}
              onPatchBlock={patchBlock}
              onPatchSettings={patchSettings}
              onColumns={(id, count) => onChange(setColumnCount(doc, id, count))}
            />
          </div>
        </div>
      )}

      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
