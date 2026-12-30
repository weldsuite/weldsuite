/**
 * A document being written for a request or template: the WeldDocs editor's
 * controller, and saving it as a PDF. The PDF keeps the document inside it, so
 * it can be opened and changed again; saving then replaces the PDF and keeps
 * the fields placed on it.
 */

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import type { DocSnapshot } from '@weldsuite/docs-engine';
import { SIGN_LIMITS, type SignDocumentDto, type SignEnvelopeDetail } from '@weldsuite/app-api-client/schemas/weldsign';
import { exportFile } from '@/app/welddocs/editor/download';
import { DocController } from '@/app/welddocs/editor/model/doc-controller';
import { imageFetcher } from '@/app/welddocs/files';
import { useFileCopy } from '@/app/welddocs/use-file-copy';
import { targetOf, useSaveWrittenDocument } from '@/hooks/queries/use-weldsign-queries';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n/provider';
import { apiErrorMessage } from '../lib/errors';

/** A document written before, opened from its PDF. */
export interface WrittenDocument {
  document: SignDocumentDto;
  snapshot: DocSnapshot;
}

interface WriterOptions {
  /** The document being changed; without it a new one is written. */
  existing?: WrittenDocument;
  /** The document's name: its file is called this, and so are the title fields in its text. */
  name: (controller: DocController) => string;
  showRuler?: boolean;
}

export function useWriter(envelope: SignEnvelopeDetail, { existing, name: nameOf, showRuler = true }: WriterOptions) {
  const { t, format, plural, language } = useI18n();
  const te = t.weldsign.editor;
  const { getToken } = useAuth();
  const fileCopy = useFileCopy();
  const saveDocument = useSaveWrittenDocument(targetOf(envelope));
  const [changed, setChanged] = useState(false);
  const [saving, setSaving] = useState(false);
  /** Set once it is saved, so leaving right after does not ask. */
  const saved = useRef(false);

  const [controller] = useState(() => {
    const onOp = () => {
      saved.current = false;
      setChanged(true);
    };
    const created = new DocController(existing?.snapshot ?? null, { onOp, locale: language });
    created.forPdf = true;
    created.setView({ showRuler });
    return created;
  });
  useSyncExternalStore(controller.subscribe, () => controller.contentVersion);
  const name = nameOf(controller);
  useEffect(() => {
    controller.options.title = name;
  }, [controller, name]);
  const empty = controller.doc.body.length <= 1;
  /** There is something to save, and to lose. */
  const dirty = changed && (!!existing || !empty);

  /** Saves the document as `<name>.pdf`; false when that failed, which it has said. */
  const save = async (): Promise<boolean> => {
    setSaving(true);
    controller.setReadOnly(true);
    try {
      const pdf = await exportFile(await fileCopy(controller.doc), name, 'pdf', { images: imageFetcher(() => getToken()), locale: language, keepSource: true });
      if (pdf.blob.size > SIGN_LIMITS.maxDocumentBytes) {
        toast.error(format(te.documents.tooLarge, { name, size: SIGN_LIMITS.maxDocumentBytes / (1024 * 1024) }));
        return false;
      }
      const { movedFields, lostFields, untidy } = await saveDocument.mutateAsync({
        file: new File([pdf.blob], pdf.filename, { type: 'application/pdf' }),
        replaces: existing?.document.id ?? null,
      });
      if (pdf.missingImages) toast.warning(t.welddocs.download.imagesLeftOut);
      if (untidy) toast.warning(te.write.checkDocuments);
      if (lostFields > 0) toast.warning(plural(lostFields, te.write.fieldsRemoved), movedFields ? { description: te.write.checkFields } : undefined);
      else if (movedFields) toast.info(te.write.checkFields);
      saved.current = true;
      setChanged(false);
      return true;
    } catch (err) {
      toast.error(format(te.documents.uploadFailed, { name, reason: apiErrorMessage(err) }));
      return false;
    } finally {
      setSaving(false);
      controller.setReadOnly(false);
    }
  };

  return {
    controller,
    name,
    empty,
    dirty,
    saving,
    save,
    /** The name changed: that is saved with the document. */
    touch: () => setChanged(true),
    /** Whether leaving now would lose something. */
    losesWork: () => dirty && !saved.current,
  };
}

export type Writer = ReturnType<typeof useWriter>;

/** What a request or template is called, for its first document; null while it has no name of its own (`untitled`). */
export function ownTitle(envelope: SignEnvelopeDetail, untitled: string): string | null {
  const title = envelope.title.trim();
  return title && title !== untitled ? title : null;
}
