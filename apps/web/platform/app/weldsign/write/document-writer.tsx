/**
 * The WeldDocs editor on a page of its own, for a further document of a request
 * or template, or one written before. No document in WeldDocs is made: what is
 * written is added as a PDF (`use-writer.ts`).
 */

import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Loader2 } from 'lucide-react';
import type { SignEnvelopeDetail } from '@weldsuite/app-api-client/schemas/weldsign';
import { Button } from '@weldsuite/ui/components/button';
import { DocEditor } from '@/app/welddocs/editor/doc-editor';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useI18n } from '@/lib/i18n/provider';
import type { EditorBack } from '../envelope/editor-frame';
import { LeaveGuard } from './leave-guard';
import { ownTitle, useWriter, type WrittenDocument } from './use-writer';

interface DocumentWriterProps {
  envelope: SignEnvelopeDetail;
  /** The request or template the document is for. */
  back: EditorBack;
  /** The document being changed; without it a new one is written. */
  existing?: WrittenDocument;
}

export function DocumentWriter({ envelope, back, existing }: Readonly<DocumentWriterProps>) {
  const { t } = useI18n();
  const te = t.weldsign.editor;
  const tw = te.write;
  const isTemplate = envelope.kind === 'template';
  const navigate = useNavigate();
  const [name, setName] = useState(() => {
    if (existing) return existing.document.name.replace(/\.pdf$/i, '');
    // Only the first document is named after the request.
    if (envelope.documents.length > 0) return t.welddocs.home.untitled;
    const untitled = isTemplate ? t.weldsign.templates.untitled : t.weldsign.home.untitled;
    return ownTitle(envelope, untitled) ?? t.welddocs.home.untitled;
  });
  const writer = useWriter(envelope, { existing, name: () => name });

  useBreadcrumbs([
    { label: t.weldsign.breadcrumb.home, href: '/weldsign' },
    ...(isTemplate ? [{ label: t.weldsign.templates.title, href: '/weldsign/templates' }] : []),
    { label: envelope.title, href: back.to },
    { label: name },
  ]);

  const rename = (next: string) => {
    setName(next);
    writer.touch();
  };

  const save = async () => {
    if (await writer.save()) await navigate({ to: back.to });
  };

  const add = isTemplate ? tw.addToTemplate : tw.addToRequest;
  return (
    <>
      <DocEditor
        controller={writer.controller}
        name={name}
        status="saved"
        canRename={!writer.saving}
        onRename={rename}
        host={{ app: 'WeldSign', back }}
        share={
          <Button size="sm" className="h-8" disabled={writer.saving || writer.empty || !writer.dirty} onClick={() => void save()}>
            {writer.saving && <Loader2 className="animate-spin" />}
            {existing ? te.save : add}
          </Button>
        }
      />
      <LeaveGuard writer={writer} title={existing ? tw.leaveChangesTitle : tw.leaveTitle} description={existing ? tw.leaveChangesDescription : tw.leaveDescription} />
    </>
  );
}
