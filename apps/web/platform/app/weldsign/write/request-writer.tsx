/**
 * Where a request starts: a blank page to write on, in the place its documents
 * get. The request's own Save turns what is written into its first document.
 */

import { useEffect, useImperativeHandle, type Ref } from 'react';
import { OBJECT } from '@weldsuite/docs-engine';
import type { SignEnvelopeDetail } from '@weldsuite/app-api-client/schemas/weldsign';
import { DocEditor } from '@/app/welddocs/editor/doc-editor';
import { useI18n } from '@/lib/i18n/provider';
import { AddDocumentButtons, type DocumentsState } from '../envelope/documents-step';
import { LeaveGuard } from './leave-guard';
import { ownTitle, useWriter } from './use-writer';

export interface RequestWriterHandle {
  /** False when it could not be saved, which it has said. */
  save: () => Promise<boolean>;
}

export interface WritingState {
  /** Something is written that is not saved. */
  dirty: boolean;
  saving: boolean;
}

interface RequestWriterProps {
  envelope: SignEnvelopeDetail;
  docs: DocumentsState;
  ref: Ref<RequestWriterHandle>;
  onStateChange: (state: WritingState) => void;
  /** Where the request has the editor's menus (with Import beside them) and, on a wide window, its toolbar. */
  into: { menus: HTMLElement | null; toolbar: HTMLElement | null };
}

/** What a document's name is cut off at when it is taken from its first line. */
const MAX_NAME = 80;

export default function RequestWriter({ envelope, docs, ref, onStateChange, into }: Readonly<RequestWriterProps>) {
  const { t } = useI18n();
  const tw = t.weldsign.editor.write;
  const writer = useWriter(envelope, {
    // Named after the request, or after its first line while the request has no name.
    name: ({ doc }) => ownTitle(envelope, t.weldsign.home.untitled) ?? firstLine(doc.body.text(0, 1000)) ?? t.welddocs.home.untitled,
    // The page is small beside the panel; the ruler is under View.
    showRuler: false,
  });
  const { dirty, saving, save } = writer;

  useImperativeHandle(ref, () => ({ save }));
  useEffect(() => onStateChange({ dirty, saving }), [dirty, saving, onStateChange]);

  return (
    <>
      <DocEditor
        into={into}
        controller={writer.controller}
        name={writer.name}
        status="saved"
        canRename={false}
        onRename={() => undefined}
        share={docs.canAdd && <AddDocumentButtons docs={docs} />}
      />
      <LeaveGuard writer={writer} title={tw.leaveChangesTitle} description={tw.leaveDescription} />
    </>
  );
}

/** The first line with something on it; what stands for pictures and tables in the text is left out. */
function firstLine(text: string): string | undefined {
  const lines = text.replaceAll(OBJECT, '').split('\n');
  return lines.map((line) => line.trim().slice(0, MAX_NAME).trim()).find(Boolean);
}
