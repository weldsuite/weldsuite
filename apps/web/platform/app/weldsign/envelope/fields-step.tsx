/**
 * Placing fields on the pages. Pick a signer and a field type, then click on a
 * page; drag a field to move it, drag a corner to resize it. The field set is
 * saved as a whole with "Save" and when the editor is left.
 *
 * `useFieldEditor` holds the field set; `FieldTools` (signer, types, selected
 * field) and `FieldPages` (the pages) show it. A request puts the tools in its
 * side panel and the pages in its preview; a template's step puts them side by
 * side (`FieldsStep`).
 */

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  Calendar,
  CheckSquare,
  Loader2,
  Mail,
  PenLine,
  Save,
  Signature,
  Trash2,
  Type,
  User,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Switch } from '@weldsuite/ui/components/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import {
  SIGN_FIELD_TYPES,
  type SignDocumentDto,
  type SignEnvelopeDetail,
  type SignFieldInput,
  type SignFieldType,
  type SignPageSize,
  type SignRecipientDto,
} from '@weldsuite/app-api-client/schemas/weldsign';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { targetOf, useSaveSignFields, useSignDocumentContent, type SignTarget } from '@/hooks/queries/use-weldsign-queries';
import { CORNERS, moveBox, placeField, pointOnPage, resizeBox, scaleFor, type Box, type Corner } from '../lib/geometry';
import { recipientColor, type RecipientColor } from '../lib/recipient-colors';
import { recipientLabel } from '../lib/recipients';
import { openPdf } from '../lib/pdf';
import { apiErrorMessage } from '../lib/errors';
import { useIsWritten } from '../lib/written';
import { PdfPage } from './pdf-page';
import { RecipientAvatar } from './recipient-avatar';

export type DraftField = SignFieldInput & { id: string };

const FIELD_ICONS: Record<SignFieldType, LucideIcon> = {
  signature: Signature,
  initials: PenLine,
  date_signed: Calendar,
  name: User,
  email: Mail,
  text: Type,
  checkbox: CheckSquare,
};

/** The id of a document's pages in the preview, to scroll to. */
export const documentAnchor = (documentId: string) => `sign-document-${documentId}`;

/** How far one press of an arrow key moves or resizes a field, in points of the page. */
const KEY_STEP = 4;
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** Widest a page is drawn, in pixels. */
const MAX_PAGE_WIDTH = 900;

let tempCounter = 0;
const TEMP_ID = 'new_';
const tempId = () => `${TEMP_ID}${++tempCounter}`;

function toDraft(fields: SignEnvelopeDetail['fields']): DraftField[] {
  return fields.map((f) => ({ ...f, label: f.label ?? null }));
}

/** The field set being edited, shared by the tools that change it and the pages that show it. */
export interface FieldEditor {
  envelope: SignEnvelopeDetail;
  target: SignTarget;
  editable: boolean;
  /** Editable and not saving: the field set is frozen while a save is in flight. */
  canEdit: boolean;
  fields: DraftField[];
  dirty: boolean;
  saving: boolean;
  signers: SignRecipientDto[];
  signerId: string | null;
  setSignerId: (id: string) => void;
  armed: SignFieldType | null;
  setArmed: (type: SignFieldType | null) => void;
  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
  colorOf: (recipientId: string) => RecipientColor;
  place: (doc: SignDocumentDto, page: number, at: { x: number; y: number }) => void;
  updateField: (id: string, patch: Partial<DraftField>) => void;
  removeField: (id: string) => void;
  /** Saves the whole field set; rejects when the save fails (which is reported already). */
  save: () => Promise<void>;
}

/** How long after the last change the fields save themselves, in milliseconds. */
const AUTOSAVE_DELAY = 1500;

/** Whether two field sets are the same; the server keeps positions as rounded numbers. */
function sameFields(a: DraftField[], b: DraftField[]): boolean {
  const near = (x: number, y: number) => Math.abs(x - y) < 0.01;
  return (
    a.length === b.length &&
    a.every((f, i) => {
      const g = b[i]!;
      return (
        f.id === g.id && f.documentId === g.documentId && f.recipientId === g.recipientId && f.type === g.type && f.page === g.page &&
        f.required === g.required && f.label === g.label && near(f.x, g.x) && near(f.y, g.y) && near(f.width, g.width) && near(f.height, g.height)
      );
    })
  );
}

/**
 * The fields of a request or template while they are placed. Changes save
 * themselves shortly after the last one, and when the editor goes away; closing
 * the tab before that asks first. `save` saves right away.
 */
export function useFieldEditor(envelope: SignEnvelopeDetail, editable: boolean): FieldEditor {
  const { t } = useI18n();
  const target = targetOf(envelope);
  const saveFields = useSaveSignFields(target, (err) => toast.error(`${t.weldsign.editor.saveFailed}: ${apiErrorMessage(err)}`));
  // Saves in the background: editing goes on meanwhile, so unlike `saveFields` it replaces nothing here.
  const autosave = useSaveSignFields(target, (err) => toast.error(`${t.weldsign.editor.saveFailed}: ${apiErrorMessage(err)}`));
  /** The server's id of each field that is known here by another, so a later save updates it. */
  const serverIds = useRef(new Map<string, string>());
  const toServer = (list: DraftField[]) => list.map((f) => ({ ...f, id: serverIds.current.get(f.id) ?? f.id }));

  const signers = envelope.recipientList.filter((r) => r.role === 'signer');
  const colorOf = useMemo(() => {
    const map = new Map(envelope.recipientList.map((r, i) => [r.id, recipientColor(i)]));
    return (recipientId: string) => map.get(recipientId) ?? recipientColor(0);
  }, [envelope.recipientList]);

  const [fields, setFields] = useState<DraftField[]>(() => toDraft(envelope.fields));
  const [dirty, setDirty] = useState(false);
  const [signerId, setSignerId] = useState<string | null>(signers[0]?.id ?? null);
  const [armed, setArmed] = useState<SignFieldType | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // While `save` is in flight the field set is frozen: the save replaces the
  // list with the server's copy, which would drop anything changed meanwhile.
  const [saving, setSaving] = useState(false);
  const canEdit = editable && !saving;

  // Keep the active signer valid when recipients change.
  useEffect(() => {
    if (!signerId || !signers.some((s) => s.id === signerId)) setSignerId(signers[0]?.id ?? null);
  }, [signers, signerId]);

  // Removing a document or a recipient removes its fields on the server. Without
  // unsaved changes the server's set is taken over; with them, the fields that
  // lost their document or recipient are dropped.
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const fieldsRef = useRef(fields);
  fieldsRef.current = fields;
  useEffect(() => {
    if (!dirtyRef.current) {
      // What a background save stored is what is here already: replacing it would deselect the field at hand.
      const next = toDraft(envelope.fields);
      if (!sameFields(toServer(fieldsRef.current), next)) setFields(next);
      return;
    }
    const documents = new Set(envelope.documents.map((d) => d.id));
    const recipients = new Set(envelope.recipientList.map((r) => r.id));
    setFields((prev) => prev.filter((f) => documents.has(f.documentId) && recipients.has(f.recipientId)));
  }, [envelope.fields, envelope.documents, envelope.recipientList]);

  const change = useCallback((next: (prev: DraftField[]) => DraftField[]) => {
    setFields(next);
    setDirty(true);
  }, []);

  /** The background save in flight; the next save waits for it, so an older field set never lands last. */
  const inFlight = useRef<Promise<void> | null>(null);
  /** The field set a background save failed on: tried again only once it changes. */
  const refused = useRef<DraftField[] | null>(null);

  const persist = async (list: DraftField[]) => {
    setSaving(true);
    try {
      await inFlight.current;
      const saved = await saveFields.mutateAsync(toServer(list));
      setFields(toDraft(saved));
      setDirty(false);
      setSelectedId(null);
    } finally {
      setSaving(false);
    }
  };

  const saveQuietly = () => {
    if (inFlight.current || saving) return;
    const list = fieldsRef.current;
    inFlight.current = autosave
      .mutateAsync(toServer(list))
      .then(
        (saved) => {
          if (saved.length === list.length) list.forEach((f, i) => serverIds.current.set(f.id, saved[i]!.id));
          // Changed meanwhile: still unsaved, and saved next.
          if (fieldsRef.current === list) setDirty(false);
        },
        // The mutation's own onError reports the failure.
        () => {
          refused.current = list;
        },
      )
      .finally(() => {
        inFlight.current = null;
      });
  };
  const saveQuietlyRef = useRef(saveQuietly);
  saveQuietlyRef.current = saveQuietly;
  const autosaving = autosave.isPending;
  useEffect(() => {
    if (!dirty || !canEdit || autosaving || refused.current === fields) return;
    const timer = window.setTimeout(() => saveQuietlyRef.current(), AUTOSAVE_DELAY);
    return () => window.clearTimeout(timer);
  }, [fields, dirty, canEdit, autosaving]);

  // Closing the tab with unsaved changes: save them, and have the browser ask first.
  useEffect(() => {
    if (!dirty || !editable) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      saveQuietlyRef.current();
      event.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty, editable]);

  // Save on the way out.
  const latest = useRef({ fields, dirty, editable });
  latest.current = { fields, dirty, editable };
  const saveRef = useRef(saveFields);
  saveRef.current = saveFields;
  useEffect(
    () => () => {
      const { fields: last, dirty: unsaved, editable: canSave } = latest.current;
      if (!unsaved || !canSave) return;
      const send = () => saveRef.current.mutate(toServer(last));
      if (inFlight.current) void inFlight.current.then(send);
      else send();
    },
    [],
  );

  // Esc stops placing / deselects; Delete removes the selected field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName));
      if (e.key === 'Escape') {
        setArmed(null);
        setSelectedId(null);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId && canEdit && !typing) {
        e.preventDefault();
        change((prev) => prev.filter((f) => f.id !== selectedId));
        setSelectedId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedId, canEdit, change]);

  return {
    envelope,
    target,
    editable,
    canEdit,
    fields,
    dirty,
    saving,
    signers,
    signerId,
    setSignerId,
    armed,
    setArmed,
    selectedId,
    setSelectedId,
    colorOf,
    place: (doc, page, at) => {
      if (!armed || !signerId) return;
      const box = placeField(armed, at, doc.pageSizes[page]!);
      const field: DraftField = { id: tempId(), documentId: doc.id, recipientId: signerId, type: armed, page, ...box, required: armed !== 'checkbox', label: null };
      change((prev) => [...prev, field]);
      setSelectedId(field.id);
    },
    updateField: (id, patch) => change((prev) => prev.map((f) => (f.id === id ? { ...f, ...patch } : f))),
    removeField: (id) => {
      change((prev) => prev.filter((f) => f.id !== id));
      setSelectedId(null);
    },
    save: () => persist(fields),
  };
}

/** The template editor's step: the tools on the left, the pages on the right. */
export function FieldsStep({ envelope, editable }: Readonly<{ envelope: SignEnvelopeDetail; editable: boolean }>) {
  const { t, format } = useI18n();
  const tf = t.weldsign.editor.fields;
  const editor = useFieldEditor(envelope, editable);

  if (envelope.documents.length === 0) return <Notice text={tf.needDocuments} />;
  if (editor.signers.length === 0) return <Notice text={envelope.kind === 'template' ? tf.needRoles : tf.needSigners} />;

  return (
    <div className="flex h-full min-h-0 flex-col lg:flex-row">
      <aside className="flex w-full shrink-0 flex-col gap-5 border-b p-4 lg:w-72 lg:overflow-y-auto lg:border-r lg:border-b-0">
        <FieldTools editor={editor} />

        {editable && (
          <div className="mt-auto flex flex-col gap-2">
            {editor.dirty && <p className="text-xs text-muted-foreground">{tf.unsaved}</p>}
            <Button
              size="sm"
              disabled={!editor.dirty || editor.saving}
              // The mutation's own onError reports the failure.
              onClick={() => editor.save().catch(() => undefined)}
            >
              {editor.saving ? <Loader2 className="animate-spin" /> : <Save />}
              {editor.saving ? t.weldsign.editor.saving : tf.save}
            </Button>
          </div>
        )}
      </aside>

      <div className="min-h-0 flex-1 overflow-auto bg-muted/40">
        {editor.armed && (
          <div className="sticky top-0 z-10 border-b bg-background/95 px-4 py-2 text-sm backdrop-blur">
            {format(tf.placing, { type: tf.types[editor.armed] })}
          </div>
        )}
        <div className="p-4 sm:p-8">
          <FieldPages editor={editor} />
        </div>
      </div>
    </div>
  );
}

/** What placing fields still waits for: a document, then someone who signs. Nothing once both are there. */
export function FieldsHint({ editor, unsaved = false }: Readonly<{ editor: FieldEditor; /** A document is written but not saved yet. */ unsaved?: boolean }>) {
  const { t } = useI18n();
  const tf = t.weldsign.editor.fields;
  const { envelope, signers } = editor;
  if (envelope.documents.length > 0 && signers.length > 0) return null;
  const missingSigner = envelope.kind === 'template' ? tf.needRoles : tf.needSigners;
  const missingDocument = unsaved ? tf.needSave : tf.needDocuments;
  return <p className="text-right text-sm text-muted-foreground">{envelope.documents.length === 0 ? missingDocument : missingSigner}</p>;
}

/**
 * Who fills in the next field, the field types, and the selected field. In a
 * side panel (`panel`) the types sit two by two under the panel's own heading.
 */
export function FieldTools({ editor, panel = false }: Readonly<{ editor: FieldEditor; panel?: boolean }>) {
  const { t } = useI18n();
  const tf = t.weldsign.editor.fields;
  const { envelope, signers, editable, armed } = editor;
  const isTemplate = envelope.kind === 'template';

  // In the panel that is said beside the section's title.
  if (envelope.documents.length === 0 || signers.length === 0) return panel ? null : <FieldsHint editor={editor} />;

  const selected = editor.fields.find((f) => f.id === editor.selectedId) ?? null;

  return (
    <>
      <section aria-label={isTemplate ? tf.role : tf.signer} className="flex flex-col gap-2">
        {!panel && <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{isTemplate ? tf.role : tf.signer}</h3>}
        <div className="-mx-2.5 flex flex-col gap-0.5">
          {signers.map((signer) => (
            <SignerButton
              key={signer.id}
              label={recipientLabel(signer, envelope.kind)}
              email={signer.email}
              color={editor.colorOf(signer.id)}
              fieldCount={editor.fields.filter((f) => f.recipientId === signer.id).length}
              active={signer.id === editor.signerId}
              onClick={() => editor.setSignerId(signer.id)}
            />
          ))}
        </div>
      </section>

      {editable && (
        <section className="flex flex-col gap-2">
          {!panel && <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{tf.fieldTypes}</h3>}
          <div className={cn('grid grid-cols-2', panel ? '-mx-2.5 gap-1' : 'gap-2 lg:grid-cols-1')}>
            {SIGN_FIELD_TYPES.map((type) => {
              const Icon = FIELD_ICONS[type];
              return (
                <button
                  key={type}
                  type="button"
                  aria-pressed={armed === type}
                  onClick={() => editor.setArmed(armed === type ? null : type)}
                  className={cn(
                    'flex items-center gap-2 rounded-md text-left text-sm transition-colors',
                    panel ? 'px-2.5 py-1.5' : 'border px-3 py-2',
                    armed === type ? 'border-primary bg-primary/10 text-foreground' : 'hover:bg-muted',
                  )}
                >
                  <Icon className="size-4 text-muted-foreground" />
                  {tf.types[type]}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {selected && (
        <SelectedFieldPanel
          field={selected}
          plain={panel}
          signers={signers}
          kind={envelope.kind}
          editable={editor.canEdit}
          onChange={(patch) => editor.updateField(selected.id, patch)}
          onDelete={() => editor.removeField(selected.id)}
        />
      )}
    </>
  );
}

/** Every document's pages, with the fields on top: click to place, drag to move. `onEditDocument` opens a document that was written here. */
export function FieldPages({ editor, onEditDocument }: Readonly<{ editor: FieldEditor; onEditDocument?: (doc: SignDocumentDto) => void }>) {
  return (
    <div className="flex flex-col items-center gap-8">
      {editor.envelope.documents.map((doc) => (
        <DocumentPages
          key={doc.id}
          target={editor.target}
          doc={doc}
          fields={editor.fields.filter((f) => f.documentId === doc.id)}
          colorOf={editor.colorOf}
          selectedId={editor.selectedId}
          placing={editor.canEdit && editor.armed !== null && editor.signerId !== null}
          editable={editor.canEdit}
          onPlace={(page, at) => editor.place(doc, page, at)}
          onSelect={editor.setSelectedId}
          onBoxChange={(id, box) => editor.updateField(id, box)}
          onEdit={onEditDocument && (() => onEditDocument(doc))}
        />
      ))}
    </div>
  );
}

function Notice({ text }: Readonly<{ text: string }>) {
  return <div className="p-10 text-center text-sm text-muted-foreground">{text}</div>;
}

interface SignerButtonProps {
  label: string;
  email: string | null;
  color: RecipientColor;
  /** How many fields this signer has on the pages, unsaved ones included. */
  fieldCount: number;
  active: boolean;
  onClick: () => void;
}

/** A signer to place fields for. The picture lines up with the section's title: the list hangs out by the row's padding. */
function SignerButton({ label, email, color, fieldCount, active, onClick }: Readonly<SignerButtonProps>) {
  const { t, plural } = useI18n();
  const count = t.weldsign.editor.fields.fieldCount;
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'flex min-w-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors',
        active ? 'bg-muted font-medium' : 'hover:bg-muted/60',
      )}
    >
      <RecipientAvatar label={label} email={email} color={color} size="line" />
      <span className="min-w-0 flex-1 truncate">{label}</span>{' '}
      <span className="shrink-0 font-normal tabular-nums text-muted-foreground">
        {fieldCount === 0 ? count.none : plural(fieldCount, count)}
      </span>
    </button>
  );
}

function SelectedFieldPanel({
  field,
  plain,
  signers,
  kind,
  editable,
  onChange,
  onDelete,
}: Readonly<{
  field: DraftField;
  /** Under a divider instead of in a box: how the panel shows it. */
  plain: boolean;
  signers: SignRecipientDto[];
  kind: SignEnvelopeDetail['kind'];
  editable: boolean;
  onChange: (patch: Partial<DraftField>) => void;
  onDelete: () => void;
}>) {
  const { t } = useI18n();
  const tf = t.weldsign.editor.fields;
  return (
    <section className={cn('flex flex-col gap-3', plain ? 'border-t pt-4' : 'rounded-lg border p-3')}>
      <h3 className="text-sm font-medium">
        {tf.selected}: {tf.types[field.type]}
      </h3>
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium">{tf.assignedTo}</span>
        <Select value={field.recipientId} disabled={!editable} onValueChange={(recipientId) => onChange({ recipientId })}>
          <SelectTrigger aria-label={tf.assignedTo} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {signers.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {recipientLabel(s, kind)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <label className="flex items-center justify-between gap-2 text-sm">
        {tf.required}
        <Switch checked={field.required} disabled={!editable} onCheckedChange={(required) => onChange({ required })} />
      </label>
      {(field.type === 'text' || field.type === 'checkbox') && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`field-label-${field.id}`} className="text-xs">
            {tf.label}
          </Label>
          <Input
            id={`field-label-${field.id}`}
            value={field.label ?? ''}
            maxLength={255}
            disabled={!editable}
            placeholder={tf.labelPlaceholder}
            onChange={(e) => onChange({ label: e.target.value || null })}
          />
        </div>
      )}
      {editable && <p className="text-xs text-muted-foreground">{tf.keyboardHint}</p>}
      {editable && (
        <Button variant={plain ? 'ghost' : 'outline'} size="sm" className={cn(plain && '-ml-2.5 h-8 self-start')} onClick={onDelete}>
          <Trash2 />
          {tf.delete}
        </Button>
      )}
    </section>
  );
}

/** All pages of one document, with its fields on top. */
function DocumentPages({
  target,
  doc,
  fields,
  colorOf,
  selectedId,
  placing,
  editable,
  onPlace,
  onSelect,
  onBoxChange,
  onEdit,
}: Readonly<{
  target: SignTarget;
  doc: SignDocumentDto;
  fields: DraftField[];
  colorOf: (recipientId: string) => RecipientColor;
  selectedId: string | null;
  placing: boolean;
  editable: boolean;
  onPlace: (page: number, at: { x: number; y: number }) => void;
  onSelect: (id: string | null) => void;
  onBoxChange: (id: string, box: Box) => void;
  /** Changes the document; only a document written here can be. */
  onEdit?: () => void;
}>) {
  const { t, format } = useI18n();
  const tf = t.weldsign.editor.fields;
  const content = useSignDocumentContent(target, doc.id);
  const written = useIsWritten(target, doc.id);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [failed, setFailed] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(MAX_PAGE_WIDTH);

  useEffect(() => {
    if (!content.data) return;
    let cancelled = false;
    let opened: PDFDocumentProxy | null = null;
    openPdf(content.data).then(
      (doc) => {
        opened = doc;
        // PDFDocumentProxy has no destroy() of its own; its loading task tears it down.
        if (cancelled) void doc.loadingTask.destroy();
        else setPdf(doc);
      },
      () => !cancelled && setFailed(true),
    );
    return () => {
      cancelled = true;
      void opened?.loadingTask.destroy();
    };
  }, [content.data]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.min(entry!.contentRect.width, MAX_PAGE_WIDTH)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <section ref={containerRef} id={documentAnchor(doc.id)} className="flex w-full max-w-[900px] scroll-mt-6 flex-col items-center gap-4">
      <div className="flex w-full items-center justify-between gap-2">
        <h3 className="min-w-0 truncate text-sm font-medium">{doc.name}</h3>
        {written && onEdit && (
          <Button variant="ghost" size="sm" className="-my-1.5 -mr-2.5 h-8" onClick={onEdit}>
            {t.common.actions.edit}
          </Button>
        )}
      </div>
      {(content.isError || failed) && <p className="text-sm text-destructive">{format(tf.documentFailed, { name: doc.name })}</p>}
      {!pdf && !content.isError && !failed && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          {format(tf.loadingDocument, { name: doc.name })}
        </p>
      )}
      {doc.pageSizes.map((size, pageIndex) => {
        const scale = scaleFor(size.width, width);
        return (
          <div key={pageIndex} className="flex flex-col items-center gap-1">
            <PdfPage pdf={pdf} pageIndex={pageIndex} size={size} scale={scale}>
              <div
                className={cn('absolute inset-0', placing && 'cursor-crosshair')}
                onPointerDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (placing) {
                    const rect = e.currentTarget.getBoundingClientRect();
                    onPlace(pageIndex, pointOnPage(e.clientX - rect.left, e.clientY - rect.top, scale));
                  } else onSelect(null);
                }}
              >
                {fields
                  .filter((f) => f.page === pageIndex)
                  .map((field) => (
                    <FieldBox
                      key={field.id}
                      field={field}
                      scale={scale}
                      color={colorOf(field.recipientId)}
                      selected={field.id === selectedId}
                      editable={editable}
                      label={tf.types[field.type]}
                      onSelect={() => onSelect(field.id)}
                      page={size}
                      onBoxChange={(box) => onBoxChange(field.id, box)}
                    />
                  ))}
              </div>
            </PdfPage>
            <span className="text-xs text-muted-foreground">{format(tf.page, { page: pageIndex + 1 })}</span>
            {/* Without a mouse there is no point on the page to click: the field goes in the middle, and the arrow keys move it. */}
            {placing && (
              <Button
                variant="outline"
                size="sm"
                className="sr-only focus-visible:not-sr-only"
                onClick={() => onPlace(pageIndex, { x: size.width / 2, y: size.height / 2 })}
              >
                {format(tf.placeOnPage, { page: pageIndex + 1 })}
              </Button>
            )}
          </div>
        );
      })}
    </section>
  );
}

/** How far a corner handle can be grabbed outside the field, and at most inside it, in pixels. */
const HANDLE_OUTSIDE = 14;
const HANDLE_INSIDE = 8;

/** A corner of the selected field: a dot on the corner, in an area large enough to grab. */
function CornerHandle({
  corner,
  color,
  small,
  inside,
  onPointerDown,
}: Readonly<{
  corner: Corner;
  color: RecipientColor;
  /** On a small field: a thinner border, and a smaller dot. */
  small: boolean;
  /** How far it reaches into the field, which needs room of its own to be dragged by. */
  inside: number;
  onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void;
}>) {
  const border = small ? 1 : 2;
  const dot = small ? 6 : 10;
  const vertical = corner.startsWith('n') ? 'top' : 'bottom';
  const horizontal = corner.endsWith('w') ? 'left' : 'right';
  // From the outside of the area to the middle of the field's border, less half the dot.
  const at = HANDLE_OUTSIDE + border / 2 - dot / 2;
  return (
    <span
      aria-hidden
      data-corner={corner}
      onPointerDown={onPointerDown}
      className={cn('absolute', corner === 'nw' || corner === 'se' ? 'cursor-nwse-resize' : 'cursor-nesw-resize')}
      style={{
        [vertical]: -(HANDLE_OUTSIDE + border),
        [horizontal]: -(HANDLE_OUTSIDE + border),
        width: HANDLE_OUTSIDE + border + inside,
        height: HANDLE_OUTSIDE + border + inside,
      }}
    >
      <span
        className={cn('absolute rounded-full bg-white', small ? 'border' : 'border-2')}
        style={{ [vertical]: at, [horizontal]: at, width: dot, height: dot, borderColor: color.border }}
      />
    </span>
  );
}

/** A field on the page; drag or the arrow keys to move, drag a corner or Shift and an arrow to resize. */
function FieldBox({
  field,
  page,
  scale,
  color,
  selected,
  editable,
  label,
  onSelect,
  onBoxChange,
}: Readonly<{
  field: DraftField;
  page: SignPageSize;
  scale: number;
  color: RecipientColor;
  selected: boolean;
  editable: boolean;
  label: string;
  onSelect: () => void;
  onBoxChange: (box: Box) => void;
}>) {
  const boxRef = useRef<HTMLButtonElement>(null);
  // A field just placed has the keyboard, to be moved to its place.
  const justPlaced = selected && field.id.startsWith(TEMP_ID);
  useEffect(() => {
    if (justPlaced) boxRef.current?.focus({ preventScroll: true });
    // Only when it appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onArrow = (e: ReactKeyboardEvent) => {
    const arrow = ARROWS[e.key];
    if (!arrow || !editable || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    onSelect();
    const change = e.shiftKey ? resizeBox : moveBox;
    onBoxChange(change({ x: field.x, y: field.y, width: field.width, height: field.height }, arrow[0] * KEY_STEP, arrow[1] * KEY_STEP, 1, page));
  };

  const Icon = FIELD_ICONS[field.type];
  const width = field.width * scale;
  const height = field.height * scale;
  // On a page drawn small (a phone) a field is a few pixels high: its icon and name shrink with it.
  const small = height < 20;
  const textSize = Math.max(6, Math.min(11, height * 0.6));

  /**
   * Pointer drag: every move is applied to the box as it was when the pointer
   * went down, so the field follows the pointer exactly.
   */
  const drag = (mode: 'move' | Corner) => (e: ReactPointerEvent<HTMLElement>) => {
    if (!editable || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    onSelect();
    boxRef.current?.focus({ preventScroll: true });
    const start: Box = { x: field.x, y: field.y, width: field.width, height: field.height };
    const startX = e.clientX;
    const startY = e.clientY;
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    const onPointerMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      onBoxChange(mode === 'move' ? moveBox(start, dx, dy, scale, page) : resizeBox(start, dx, dy, scale, page, mode));
    };
    const onUp = () => {
      target.removeEventListener('pointermove', onPointerMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
    };
    target.addEventListener('pointermove', onPointerMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  };

  return (
    <button
      ref={boxRef}
      type="button"
      aria-label={label}
      aria-pressed={selected}
      onPointerDown={drag('move')}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      onKeyDown={onArrow}
      className={cn(
        'absolute flex touch-none select-none items-center justify-center rounded-sm font-medium leading-none',
        small ? 'border px-0.5' : 'border-2 px-1',
        editable && 'cursor-move',
        // Its corners stay in reach under a field beside it.
        selected && 'z-10',
      )}
      style={{
        left: field.x * scale,
        top: field.y * scale,
        width,
        height,
        fontSize: textSize,
        borderColor: color.border,
        background: color.fill,
        color: color.border,
        boxShadow: selected ? `0 0 0 2px ${color.border}55` : undefined,
      }}
    >
      {field.type !== 'checkbox' && height >= 6 && (
        <span className="flex min-w-0 items-center gap-1 overflow-hidden">
          <Icon className="shrink-0" style={{ width: textSize + 1, height: textSize + 1 }} />
          <span className="truncate leading-tight">{field.label || label}</span>
        </span>
      )}
      {selected &&
        editable &&
        CORNERS.map((corner) => (
          <CornerHandle
            key={corner}
            corner={corner}
            color={color}
            small={small}
            inside={Math.min(HANDLE_INSIDE, width / 4, height / 4)}
            onPointerDown={drag(corner)}
          />
        ))}
    </button>
  );
}
