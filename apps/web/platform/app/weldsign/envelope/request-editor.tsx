/**
 * A draft request on one page, laid out as an invoice is in WeldBooks: the
 * documents on the left, with their fields placed on the pages, and the request
 * on the right (documents, recipients, fields, settings).
 * Save and Send are in the bar on top.
 *
 * Without a document yet, the left is a page to write one on, with the editor's
 * menus in the bar on top and its toolbar below that; Save makes it the request's
 * first document.
 *
 * Everything but that and the fields is saved as it is changed; the fields are
 * saved with Save, before Send, and when the page is left.
 */

import { lazy, Suspense, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import type { SignEnvelopeDetail } from '@weldsuite/app-api-client/schemas/weldsign';
import { DocSkeleton } from '@/app/welddocs/doc/doc-skeleton';
import { FLOATING_DRAWER_WIDTH } from '@/components/layout/floating-drawer';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { useMediaQuery } from '@/hooks/use-media-query';
import { targetOf, useUpdateSignEnvelope } from '@/hooks/queries/use-weldsign-queries';
import { EnvelopeStatusBadge } from '../components/status-badge';
import { readinessProblems } from '../lib/readiness';
import { AddDocumentMenu, DocumentDialogs, DocumentList, DocumentsEmptyState, DropOverlay, useDocuments } from './documents-step';
import { EditorHeader, type EditorBack } from './editor-frame';
import { documentAnchor, FieldPages, FieldsHint, FieldTools, useFieldEditor } from './fields-step';
import { PanelSection } from './panel-section';
import { RecipientsStep } from './recipients-step';
import { ReviewCredits, ReviewSettings, SendButton } from './review-step';
import type { RequestWriterHandle, WritingState } from '../write/request-writer';

// The document editor is large, and only a request without documents needs it.
const RequestWriter = lazy(() => import('../write/request-writer'));

/** From where the panel is beside the documents: Tailwind's `lg`, which the layout below uses. */
const WIDE = '(min-width: 64rem)';

interface RequestEditorProps {
  envelope: SignEnvelopeDetail;
  editable: boolean;
  back: EditorBack;
  /** A strip under the header, for example "read only". */
  banner?: ReactNode;
}

export function RequestEditor({ envelope, editable, back, banner }: Readonly<RequestEditorProps>) {
  const { t, format } = useI18n();
  const te = t.weldsign.editor;
  const update = useUpdateSignEnvelope(targetOf(envelope));
  const writer = useRef<RequestWriterHandle>(null);
  const [draft, setDraft] = useState<WritingState>({ dirty: false, saving: false });
  const [menus, setMenus] = useState<HTMLElement | null>(null);
  const [toolbar, setToolbar] = useState<HTMLElement | null>(null);
  // Side by side, the toolbar runs over the panel too; stacked, it stays with the page it is for.
  const wide = useMediaQuery(WIDE);
  // What is written stays until it is saved, also when another document comes in meanwhile.
  const writing = editable && (envelope.documents.length === 0 || draft.dirty);
  const docs = useDocuments(envelope, editable, {
    writing,
    beforeAdd: async () => {
      if (!draft.dirty) return 0;
      return (await writer.current?.save()) ? 1 : null;
    },
  });
  const editor = useFieldEditor(envelope, editable);
  // Checked against the fields as they are on the page, saved or not: Send saves them first.
  const saving = editor.saving || draft.saving;
  const save = async () => {
    if (draft.dirty) await writer.current?.save();
    // The save reports its own failure.
    if (editor.dirty) await editor.save().catch(() => undefined);
  };
  const problems = readinessProblems({ documents: envelope.documents, recipientList: envelope.recipientList, fields: editor.fields });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <EditorHeader
        title={envelope.title}
        titleLabel={te.titleLabel}
        onRename={editable ? (next) => update.mutate({ title: next.slice(0, 255) }) : undefined}
        back={back}
        badge={<EnvelopeStatusBadge status={envelope.status} />}
        menusRef={writing ? setMenus : undefined}
      >
        {editable && (
          <>
            <Button
              variant="outline"
              size="sm"
              className="h-8"
              disabled={!(editor.dirty || draft.dirty) || saving}
              onClick={() => void save()}
            >
              {saving && <Loader2 className="animate-spin" />}
              {saving ? te.saving : te.save}
            </Button>
            <SendButton envelope={envelope} editable={editable} problems={problems} beforeSend={editor.dirty ? editor.save : undefined} />
          </>
        )}
      </EditorHeader>

      {banner}

      {writing && wide && <div ref={setToolbar} className="@container/editor min-h-12 shrink-0 empty:border-b empty:bg-muted/30" />}

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
        <section
          aria-label={te.preview}
          className="relative order-2 flex min-w-0 flex-col bg-muted/40 lg:order-1 lg:min-h-0 lg:flex-1"
          {...docs.dropHandlers}
        >
          {editor.armed && (
            <div className="pointer-events-none absolute left-1/2 top-4 z-10 w-max max-w-[calc(100%-2rem)] -translate-x-1/2 rounded-md border bg-background px-3 py-1.5 text-center text-sm shadow-sm">
              {format(te.fields.placing, { type: te.fields.types[editor.armed] })}
            </div>
          )}
          {writing ? (
            <div className="h-[75svh] lg:h-auto lg:min-h-0 lg:flex-1">
              <Suspense fallback={<DocSkeleton pageOnly />}>
                <RequestWriter ref={writer} envelope={envelope} docs={docs} onStateChange={setDraft} into={{ menus, toolbar }} />
              </Suspense>
            </div>
          ) : (
            <div className="custom-scrollbar flex flex-1 flex-col px-4 py-6 lg:min-h-0 lg:overflow-y-auto lg:px-8 lg:py-8">
              {envelope.documents.length === 0 ? (
                <div className="m-auto">
                  <DocumentsEmptyState docs={docs} />
                </div>
              ) : (
                <FieldPages editor={editor} onEditDocument={docs.editWritten} />
              )}
            </div>
          )}
          {docs.dragOver && <DropOverlay />}
        </section>

        <aside
          className={cn(
            'custom-scrollbar order-1 shrink-0 border-border lg:order-2 lg:w-(--panel-width) lg:overflow-y-auto lg:border-l',
            // Its fields are flat: a border, without the shadow they have elsewhere.
            '**:data-[slot=input]:shadow-none **:data-[slot=input-group]:shadow-none **:data-[slot=select-trigger]:shadow-none **:data-[slot=textarea]:shadow-none',
          )}
          // As wide as WeldAgent, which opens beside it.
          style={{ '--panel-width': `${FLOATING_DRAWER_WIDTH}px` } as CSSProperties}
        >
          <PanelSection title={te.documents.title} description={te.documents.description} action={docs.canAdd && <AddDocumentMenu docs={docs} />}>
            <DocumentList
              docs={docs}
              onOpen={(doc) => document.getElementById(documentAnchor(doc.id))?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            />
          </PanelSection>

          <RecipientsStep envelope={envelope} editable={editable} />

          <PanelSection title={te.fields.title} description={editable ? te.fields.description : undefined} action={<FieldsHint editor={editor} unsaved={draft.dirty} />}>
            <FieldTools editor={editor} panel />
          </PanelSection>

          <PanelSection title={te.steps.settings}>
            <ReviewSettings envelope={envelope} editable={editable} />
          </PanelSection>

          <ReviewCredits envelope={envelope} />
        </aside>
      </div>

      <DocumentDialogs docs={docs} />
    </div>
  );
}
