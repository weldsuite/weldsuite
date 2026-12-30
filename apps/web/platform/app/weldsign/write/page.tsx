/**
 * Writing a document for a request or a template, or changing one written
 * before (`?document=<id>`), on a page of its own. The page loads what the
 * writer needs; `DocumentWriter` is the editor.
 */

import { useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearch } from '@tanstack/react-router';
import { useCan } from '@weldsuite/permissions/react';
import { readPdfSource } from '@weldsuite/docs-engine/pdf-source';
import type { SignEnvelopeDetail } from '@weldsuite/app-api-client/schemas/weldsign';
import { DocSkeleton } from '@/app/welddocs/doc/doc-skeleton';
import { useI18n } from '@/lib/i18n/provider';
import { targetOf, useSignDocumentContent, useSignEnvelope, useSignTemplate, weldsignDocumentKeys } from '@/hooks/queries/use-weldsign-queries';
import type { EditorBack } from '../envelope/editor-frame';
import { isNotFound } from '../lib/errors';
import { DocumentWriter } from './document-writer';

export function WriteForRequestPage() {
  const { t } = useI18n();
  const { envelopeId = '' } = useParams({ strict: false });
  const { data, isLoading, error } = useSignEnvelope(envelopeId);
  const te = t.weldsign.editor;
  const back = { to: `/weldsign/${envelopeId}`, label: te.write.backToRequest };

  if (isLoading) return <DocSkeleton />;
  if (error || !data) return <Notice text={isNotFound(error) ? te.notFound : te.loadFailed} back={{ to: '/weldsign', label: te.backHome }} />;
  if (!data.canEdit) return <Notice text={te.readOnly} back={back} />;
  return <Writer key={data.id} envelope={data} back={back} />;
}

export function WriteForTemplatePage() {
  const { t } = useI18n();
  const { templateId = '' } = useParams({ strict: false });
  const canRead = useCan('sign_templates:read');
  const { data, isLoading, error } = useSignTemplate(templateId, canRead);
  const tt = t.weldsign.templates;
  const back = { to: `/weldsign/templates/${templateId}`, label: t.weldsign.editor.write.backToTemplate };
  const home = { to: '/weldsign/templates', label: tt.editor.backToTemplates };

  if (!canRead) return <Notice text={tt.noAccess} back={{ to: '/weldsign', label: t.weldsign.editor.backHome }} />;
  if (isLoading) return <DocSkeleton />;
  if (error || !data) return <Notice text={isNotFound(error) ? tt.editor.notFound : tt.editor.loadFailed} back={home} />;
  if (!data.canEdit) return <Notice text={tt.editor.readOnly} back={back} />;
  return <Writer key={data.id} envelope={data} back={back} />;
}

function Writer({ envelope, back }: Readonly<{ envelope: SignEnvelopeDetail; back: EditorBack }>) {
  const { document: documentId } = useSearch({ strict: false }) as { document?: string };
  if (!documentId) return <DocumentWriter key="new" envelope={envelope} back={back} />;
  return <ExistingWriter key={documentId} envelope={envelope} documentId={documentId} back={back} />;
}

/** Opens the document kept in the PDF of one written before. */
function ExistingWriter({ envelope, documentId, back }: Readonly<{ envelope: SignEnvelopeDetail; documentId: string; back: EditorBack }>) {
  const { t } = useI18n();
  const tw = t.weldsign.editor.write;
  const document = envelope.documents.find((d) => d.id === documentId);
  const content = useSignDocumentContent(targetOf(envelope), document ? documentId : null);
  const source = useQuery({
    queryKey: [...weldsignDocumentKeys.content(documentId), 'source'],
    queryFn: () => readPdfSource(new Uint8Array(content.data!)),
    enabled: !!content.data,
    staleTime: Number.POSITIVE_INFINITY,
    meta: { persist: false },
  });

  if (!document || content.isError || source.data === null) return <Notice text={tw.cannotEdit} back={back} />;
  if (!source.data) return <DocSkeleton />;
  return <DocumentWriter envelope={envelope} back={back} existing={{ document, snapshot: source.data }} />;
}

function Notice({ text, back }: Readonly<{ text: string; back: EditorBack }>) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-10 text-center text-sm text-muted-foreground">
      <p>{text}</p>
      <Link to={back.to} className="text-primary underline">
        {back.label}
      </Link>
    </div>
  );
}
