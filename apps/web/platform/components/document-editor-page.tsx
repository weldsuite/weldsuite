
import React, { useCallback, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Sheet, SheetContent, SheetTitle } from '@weldsuite/ui/components/sheet';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';
import { WysiwygEditor, DefaultToolbar } from '@/components/wysiwyg-editor/wysiwyg-editor';
import type { ToolbarProps } from '@/components/wysiwyg-editor/wysiwyg-editor';

// ============================================================================
// Shared document editor page layout
// Extracted from weldflow/project/documents — used by weldflow documents,
// welddesk knowledge articles, and any other rich-text editing page.
// ============================================================================

interface DocumentEditorPageProps {
  /** Initial HTML content for the editor */
  initialContent?: string;
  /** Initial title */
  initialTitle?: string;
  /** Cover image URL */
  coverImage?: string;
  /** Whether the editor is editable */
  editable?: boolean;
  /** Placeholder text for content area */
  contentPlaceholder?: string;
  /** Show the title field */
  showTitle?: boolean;
  /** Show cover image support */
  showCoverImage?: boolean;

  // ── Callbacks ──────────────────────────────────────────────────────────
  /** Called when content changes (HTML string) */
  onContentChange?: (html: string) => void;
  /** Called when title changes */
  onTitleChange?: (title: string) => void;
  /** Called when cover image changes */
  onCoverImageChange?: (url: string | undefined) => void;
  /** Called to upload a cover image, returns the URL */
  onCoverImageUpload?: (file: File) => Promise<string | undefined>;
  /** Whether a cover image is currently uploading */
  isUploadingCover?: boolean;

  // ── Toolbar customization ─────────────────────────────────────────────
  /** Content rendered to the left of the formatting toolbar (e.g. back button) */
  toolbarLeft?: React.ReactNode;
  /** Content rendered to the right of the formatting toolbar (e.g. save button, presence) */
  toolbarRight?: React.ReactNode;
  /** Completely override the toolbar rendering */
  renderToolbar?: (toolbarProps: ToolbarProps) => React.ReactNode;

  // ── Side panel ────────────────────────────────────────────────────────
  /** Optional side panel (e.g. article settings) */
  sidePanel?: React.ReactNode;
  /** Names the side panel: on a phone it is behind a button with this name. */
  sidePanelLabel?: string;

  // ── Refs ───────────────────────────────────────────────────────────────
  /** Ref to the content editable div */
  contentRef?: React.RefObject<HTMLDivElement | null>;
  /** Ref to the title editable div */
  titleRef?: React.RefObject<HTMLDivElement | null>;

  /** Additional class name for the root element */
  className?: string;
}

export function DocumentEditorPage({
  initialContent = '',
  initialTitle = '',
  coverImage,
  editable = true,
  contentPlaceholder = "Press / for commands or start typing...",
  showTitle = true,
  showCoverImage = true,
  onContentChange,
  onTitleChange,
  onCoverImageChange,
  onCoverImageUpload,
  isUploadingCover,
  toolbarLeft,
  toolbarRight,
  renderToolbar,
  sidePanel,
  sidePanelLabel,
  contentRef,
  titleRef,
  className,
}: Readonly<DocumentEditorPageProps>) {
  // Beside the text on a phone, the panel left a strip two words wide to write in.
  const panelInSheet = useIsMobile() && Boolean(sidePanel);
  const [panelOpen, setPanelOpen] = useState(false);

  const defaultToolbarRenderer = useCallback((toolbarProps: ToolbarProps) => (
    <div className="bg-background sticky top-0 z-10 w-full border-b">
      {/* The formatting buttons wrap onto a second row when the row is narrow (a side
          panel open at 1280px): a sideways scroll with its scrollbar hidden hid them. */}
      <div className="flex items-center gap-2 px-3 py-2 max-md:flex-wrap">
        {/* On a phone the formatting buttons get a row of their own, under the others. */}
        <div className="flex items-center gap-2 min-w-0 flex-1 max-md:contents">
          {toolbarLeft}
          {toolbarLeft && <div className="w-px h-5 bg-border mx-1 max-md:hidden" />}
          <div className="contents max-md:order-last max-md:flex max-md:basis-full max-md:flex-wrap">
            <DefaultToolbar {...toolbarProps} />
          </div>
        </div>
        {(toolbarRight || panelInSheet) && (
          <div className="flex items-center gap-2 ml-auto flex-shrink-0">
            {panelInSheet && (
              <Button variant="outline" size="icon" className="size-8" aria-label={sidePanelLabel} onClick={() => setPanelOpen(true)}>
                <SlidersHorizontal className="size-4" />
              </Button>
            )}
            {toolbarRight}
          </div>
        )}
      </div>
    </div>
  ), [toolbarLeft, toolbarRight, panelInSheet, sidePanelLabel]);

  return (
    <div className={cn('flex flex-col h-full bg-background', className)}>
      <div className="flex-1 overflow-hidden flex">
        {/* Main editor area */}
        <div className="flex-1 flex flex-col min-w-0">
          <WysiwygEditor
            initialContent={initialContent}
            initialTitle={initialTitle}
            showTitle={showTitle}
            showCoverImage={showCoverImage}
            coverImage={coverImage}
            editable={editable}
            contentPlaceholder={contentPlaceholder}
            onContentChange={onContentChange}
            onTitleChange={onTitleChange}
            onCoverImageChange={onCoverImageChange}
            onCoverImageUpload={onCoverImageUpload}
            isUploadingCover={isUploadingCover}
            contentRef={contentRef}
            titleRef={titleRef}
            renderToolbar={renderToolbar || defaultToolbarRenderer}
          />
        </div>

        {/* Optional side panel */}
        {sidePanel && !panelInSheet && (
          <div className="w-80 border-l bg-muted/30 overflow-y-auto flex-shrink-0">
            {sidePanel}
          </div>
        )}
      </div>

      {panelInSheet && (
        <Sheet open={panelOpen} onOpenChange={setPanelOpen}>
          <SheetContent side="right" className="w-full gap-0 overflow-y-auto pt-10 sm:max-w-sm">
            <SheetTitle className="sr-only">{sidePanelLabel}</SheetTitle>
            {sidePanel}
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}

export type { DocumentEditorPageProps, ToolbarProps };
