import { useId, useState } from 'react';
import { Download, FileText, Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type {
  ProofType,
  RegistrationDocument,
  RegistrationDocumentKind,
  RegistrationIdentityType,
  RegistrationProblem,
  RegistrationRequirement,
  SupportingDocumentTemplate,
} from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { Button } from '@weldsuite/ui/components/button';
import { Dropzone, DropzoneContent, DropzoneEmptyState } from '@weldsuite/ui/components/dropzone';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Label } from '@weldsuite/ui/components/label';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { getTranslations } from '@/lib/i18n';
import {
  useDeleteRegistrationDocument,
  useUploadRegistrationDocument,
} from '@/hooks/queries/use-phone-number-registration-queries';
import { ACCEPTED_DOCUMENT_TYPES, MAX_DOCUMENT_BYTES } from '@/lib/telephony/encrypt-document';
import { documentNeeds, isDocumentCurrent } from '@/lib/telephony/registration';
import { ProblemList } from './problem-list';
import { useDocumentProgress } from './use-document-progress';

interface UploadSlotProps {
  title: string;
  /** Proof types the customer chooses between; a supporting document has a template instead. */
  proofTypes?: readonly ProofType[];
  template?: SupportingDocumentTemplate;
  kind: RegistrationDocumentKind;
  /** How many are asked for; absent for a single template document. */
  quantity?: number;
  /** The template is a form for this one order, not a document kept with the identity. */
  onetime?: boolean;
  documents: readonly RegistrationDocument[];
  target: { identityId: string } | { addressId: string };
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
}

function UploadSlot({
  title,
  proofTypes,
  template,
  kind,
  quantity,
  onetime = false,
  documents,
  target,
  busy,
  onBusyChange,
}: Readonly<UploadSlotProps>) {
  const t = getTranslations('settings').phoneNumbers.newNumber.documents;
  const upload = useUploadRegistrationDocument();
  const remove = useDeleteRegistrationDocument();
  const [typeId, setTypeId] = useState(proofTypes?.[0]?.id ?? '');
  const [error, setError] = useState<string | null>(null);

  const documentTypeId = template ? template.templateId : typeId;
  const documentTypeName = template ? template.name : proofTypes?.find((type) => type.id === typeId)?.name;
  const have = documents.length;
  const full = quantity !== undefined && have >= quantity;

  const onFile = async (file: File) => {
    setError(null);
    onBusyChange(true);
    try {
      await upload.mutateAsync({ file, kind, documentTypeId, documentTypeName, onetime, ...target });
    } catch {
      setError(t.uploadFailed);
    } finally {
      onBusyChange(false);
    }
  };

  const onRemove = (id: string) => {
    remove.mutate(id, { onError: () => toast.error(t.removeFailed) });
  };

  return (
    <section className="space-y-3 rounded-md border border-border p-4" aria-label={title}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium">{title}</h3>
        {quantity === undefined ? null : (
          <span className="text-xs text-muted-foreground" aria-live="polite">
            {fillTemplate(t.uploadedOf, { done: String(Math.min(have, quantity)), total: String(quantity) })}
          </span>
        )}
      </div>

      {template ? <TemplateInfo template={template} /> : null}
      {!template && proofTypes && proofTypes.length > 0 ? (
        <ProofTypePicker proofTypes={proofTypes} typeId={typeId} onTypeChange={setTypeId} />
      ) : null}

      <DocumentList documents={documents} disabled={remove.isPending || busy} onRemove={onRemove} />

      {full ? null : (
        <Dropzone
          accept={ACCEPTED_DOCUMENT_TYPES}
          maxSize={MAX_DOCUMENT_BYTES}
          maxFiles={1}
          multiple={false}
          disabled={busy || documentTypeId === ''}
          className="py-6"
          onDrop={(accepted, rejected) => {
            if (rejected.length > 0) {
              setError(t.rejected);
              return;
            }
            const file = accepted[0];
            if (file) void onFile(file);
          }}
        >
          <DropzoneBody uploading={busy && upload.isPending} />
        </Dropzone>
      )}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  );
}

/** A supporting document's form: a link to download it, or its name when the carrier gives no link. */
function TemplateInfo({ template }: Readonly<{ template: SupportingDocumentTemplate }>) {
  const t = getTranslations('settings').phoneNumbers.newNumber.documents;
  return (
    <div className="space-y-1 text-sm">
      <p className="text-muted-foreground">{t.templateHint}</p>
      {template.url ? (
        <Button asChild variant="outline" size="sm">
          <a href={template.url} target="_blank" rel="noopener noreferrer">
            <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            {t.downloadTemplate}: {template.name}
          </a>
        </Button>
      ) : (
        <p className="font-medium">{template.name}</p>
      )}
    </div>
  );
}

/** The proof types a slot accepts: a choice when there are several. */
function ProofTypePicker({
  proofTypes,
  typeId,
  onTypeChange,
}: Readonly<{ proofTypes: readonly ProofType[]; typeId: string; onTypeChange: (id: string) => void }>) {
  const t = getTranslations('settings').phoneNumbers.newNumber.documents;
  const typeLabelId = useId();
  return (
    <div className="space-y-2">
      <Label id={typeLabelId}>{t.proofType}</Label>
      {proofTypes.length > 1 ? (
        <Select value={typeId} onValueChange={onTypeChange}>
          <SelectTrigger aria-labelledby={typeLabelId}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {proofTypes.map((type) => (
              <SelectItem key={type.id} value={type.id}>
                {type.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <p className="text-sm">{proofTypes[0]?.name}</p>
      )}
      <p className="text-xs text-muted-foreground">
        {fillTemplate(t.accepted, { types: proofTypes.map((p) => p.name).join(', ') })}
      </p>
    </div>
  );
}

/** The files uploaded to a slot, each with a remove button. */
function DocumentList({
  documents,
  disabled,
  onRemove,
}: Readonly<{ documents: readonly RegistrationDocument[]; disabled: boolean; onRemove: (id: string) => void }>) {
  const t = getTranslations('settings').phoneNumbers.newNumber.documents;
  if (documents.length === 0) return null;
  return (
    <ul className="space-y-1">
      {documents.map((doc) => (
        <li key={doc.id} className="flex items-center gap-2 rounded-md bg-muted/40 px-2 py-1.5 text-sm">
          <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{doc.fileName}</span>
          {doc.documentTypeName ? (
            <span className="hidden text-xs text-muted-foreground @md:inline">{doc.documentTypeName}</span>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            disabled={disabled}
            onClick={() => onRemove(doc.id)}
            aria-label={`${t.remove}: ${doc.fileName}`}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </li>
      ))}
    </ul>
  );
}

/** Inside the drop zone: progress while a file is encrypted and sent, else the drop prompt. */
function DropzoneBody({ uploading }: Readonly<{ uploading: boolean }>) {
  const t = getTranslations('settings').phoneNumbers.newNumber.documents;
  if (!uploading) {
    return (
      <>
        <DropzoneEmptyState />
        <DropzoneContent />
      </>
    );
  }
  return (
    <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      {t.uploading}
    </div>
  );
}

export interface DocumentsStepProps {
  requirement: RegistrationRequirement;
  identityType: RegistrationIdentityType;
  identityId: string;
  addressId: string;
  problems?: readonly RegistrationProblem[];
}

/** Step: the proofs and supporting documents the requirement asks for, encrypted in the browser before they leave it. */
export function DocumentsStep({
  requirement,
  identityType,
  identityId,
  addressId,
  problems,
}: Readonly<DocumentsStepProps>) {
  const t = getTranslations('settings').phoneNumbers.newNumber.documents;
  const needs = documentNeeds(requirement, identityType);
  const { identityDocuments, addressDocuments, isLoading, progress } = useDocumentProgress(
    requirement,
    identityType,
    identityId,
    addressId,
  );
  const [busy, setBusy] = useState(false);

  if (isLoading) return <InlineSpinner />;

  const identityTarget = { identityId };
  // A document past its expiry no longer counts, so its slot asks for it again.
  const proofs = (docs: readonly RegistrationDocument[]) =>
    docs.filter((d) => d.kind === 'proof' && isDocumentCurrent(d));
  const byTemplate = (templateId: string) =>
    identityDocuments.filter(
      (d) => d.kind === 'supporting_document' && d.documentTypeId === templateId && isDocumentCurrent(d),
    );

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold">{t.title}</h2>
        <p className="text-sm text-muted-foreground">{t.description}</p>
      </div>
      <InfoBanner variant="neutral">{t.encryptNote}</InfoBanner>
      <ProblemList problems={problems} />

      {needs.identityProofs.qty > 0 ? (
        <UploadSlot
          title={t.identityTitle}
          kind="proof"
          proofTypes={needs.identityProofs.types}
          quantity={needs.identityProofs.qty}
          documents={proofs(identityDocuments)}
          target={identityTarget}
          busy={busy}
          onBusyChange={setBusy}
        />
      ) : null}
      {needs.addressProofs.qty > 0 ? (
        <UploadSlot
          title={t.addressTitle}
          kind="proof"
          proofTypes={needs.addressProofs.types}
          quantity={needs.addressProofs.qty}
          documents={proofs(addressDocuments)}
          target={{ addressId }}
          busy={busy}
          onBusyChange={setBusy}
        />
      ) : null}
      {needs.supporting ? (
        <UploadSlot
          title={`${t.supportingTitle}: ${needs.supporting.name}`}
          kind="supporting_document"
          template={needs.supporting}
          quantity={1}
          documents={byTemplate(needs.supporting.templateId)}
          target={identityTarget}
          busy={busy}
          onBusyChange={setBusy}
        />
      ) : null}
      {needs.onetime ? (
        <UploadSlot
          title={`${t.onetimeTitle}: ${needs.onetime.name}`}
          kind="supporting_document"
          template={needs.onetime}
          quantity={1}
          onetime
          documents={byTemplate(needs.onetime.templateId)}
          target={identityTarget}
          busy={busy}
          onBusyChange={setBusy}
        />
      ) : null}

      {progress?.complete ? (
        <InfoBanner variant="success">{t.complete}</InfoBanner>
      ) : null}
    </div>
  );
}
