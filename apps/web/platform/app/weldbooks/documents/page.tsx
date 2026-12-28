import { DocumentChatSection } from '@/components/accounting/questions/document-chat-section';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { RecordChip } from '@weldsuite/ui/components/record-chip';
import { useObjectPanelUrlSync } from '@/components/object-panel';
import { useRecordLink } from '@/components/object-panel/record-link';
import { accountingKeys, useAccountingBill, useAccountingInvoice } from '@/hooks/queries/use-accounting-queries';
import { useFileUpload } from '@/hooks/use-file-upload';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@weldsuite/ui/components/table';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@weldsuite/ui/components/alert-dialog';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { DropArea, DropAreaOverlay } from '@weldsuite/ui/components/drop-area';
import { Upload } from 'lucide-react';
import {
  FileText,
  Eye,
  Scan,
  FileCheck,
  FileWarning,
  Loader2,
  UserPlus,
  X,
  Receipt,
  Ban,
  RotateCcw,
  Trash2,
  ExternalLink,
  PencilLine,
} from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { accountingApi } from '@/lib/api/domains/weldbooks';
import {
  RESCANNABLE_STATUSES,
  canOpenDocument,
  documentFileUrl,
  documentState,
  isImageDocument,
  processErrorMessage,
  type DocumentState,
} from './document-actions';
import { useI18n } from '@/lib/i18n/provider';
import { useCurrentEntityCurrency } from '@/hooks/use-current-entity-currency';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import { useTranslations } from '@weldsuite/i18n/client';
import type { TranslationsType } from '@/lib/i18n/types';
import { WeldbooksEntityList } from '@/components/accounting/weldbooks-entity-list';
import { isFeatureAvailable } from '@/lib/edition';
import { useEntityDocumentStats, useEntityDocuments } from '@/hooks/queries/use-weldbooks-receipts-queries';
import { useRouter } from '@/lib/router';
import { InboxAddressCard } from './inbox-address-card';
import { reviewPath } from './review/review-screen';
import {
  ContactCell,
  RowAmount,
  RowText,
  RowTitle,
  StatusChip,
  type ChipTone,
} from '@/components/accounting/weldbooks-row-cells';
import {
  EmptyStateIllustration,
  type ColumnDef,
  type FilterConfig,
  type ActiveFilter,
  type GroupConfig,
} from '@/components/entity-list';

type DocumentsTranslations = TranslationsType['accounting']['documents'];

interface OcrVendor {
  name: string | null;
  address: string | null;
  taxNumber: string | null;
  kvkNumber: string | null;
  iban: string | null;
  bic: string | null;
}

interface OcrLineItem {
  description: string;
  quantity: number | null;
  unitPrice: number | null;
  taxRate: number | null;
  total: number | null;
}

interface OcrTaxBreakdown {
  rate: number;
  taxableAmount: number;
  taxAmount: number;
}

interface OcrResult {
  vendor: OcrVendor;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  dueDate: string | null;
  currency: string | null;
  lineItems: OcrLineItem[];
  subtotal: number | null;
  taxBreakdown: OcrTaxBreakdown[];
  totalTax: number | null;
  total: number | null;
  paymentReference: string | null;
  iban: string | null;
  confidence: {
    overall: number;
    fields: Record<string, number>;
  };
  rawText: string | null;
}

interface DocumentRow {
  id: string;
  fileName: string;
  type?: string | null;
  source?: string | null;
  status: string;
  fileKey?: string | null;
  matchedContactId?: string | null;
  mimeType?: string | null;
  ocrResult?: OcrResult | null;
  /** The record the document became (`bill`, `invoice`, `journal_entry`, `expense`), once it is linked. */
  linkedEntityType?: string | null;
  linkedEntityId?: string | null;
}

/** Inbox statuses whose chip tone differs from the shared default mapping. */
const DOCUMENT_STATUS_TONES: Partial<Record<string, ChipTone>> = {
  pending: 'gray',
  processing: 'blue',
  linked: 'indigo',
};

const ACCEPTED_TYPES = 'application/pdf,.pdf,image/jpeg,image/jpg,image/png,image/webp';

/** How long the "Done" line of a finished upload stays above the list. */
const UPLOAD_DONE_VISIBLE_MS = 4000;

/** The translated name of a document's type or source; a code the dictionary lacks is shown as plain words. */
function documentCodeLabel(code: string | null | undefined, labels: Record<string, string>): string {
  if (!code) return '';
  return labels[code] ?? code.replaceAll('_', ' ');
}

/** PDFs and the image formats OCR reads. Some systems hand over a PDF with no type. */
function isScannableFile(file: File): boolean {
  if (file.type === 'application/pdf' || /^image\/(jpe?g|png|webp)$/.test(file.type)) return true;
  return !file.type && file.name.toLowerCase().endsWith('.pdf');
}

/** `?document=<id>` (a link from a bill or a bank transaction) opens that document's dialog. */
function useOpenDocumentFromUrl(
  receipts: boolean,
  router: ReturnType<typeof useRouter>,
  setSelectedDoc: (doc: DocumentRow) => void,
): void {
  const { document: documentParam } = useSearch({ strict: false }) as { document?: string };
  const openedParam = useRef<string | null>(null);
  useEffect(() => {
    if (!documentParam || openedParam.current === documentParam) return;
    openedParam.current = documentParam;
    accountingApi
      .getDocument(documentParam)
      .then((full) => {
        if (!full?.data) return;
        // Where the edition has the review screen, a document still to check opens there; a booked one shows its dialog.
        if (receipts && full.data.status !== 'linked') router.replace(reviewPath(full.data.id));
        else setSelectedDoc(full.data as unknown as DocumentRow);
      })
      // A document that cannot be read leaves the list as it is.
      .catch(() => {});
  }, [documentParam, receipts, router, setSelectedDoc]);
}

function DocumentTitleIcon({ doc }: { doc: DocumentRow | null }) {
  if (doc?.ocrResult) return <FileCheck className="h-5 w-5" />;
  if (doc?.status === 'failed') return <FileWarning className="h-5 w-5" />;
  return <FileText className="h-5 w-5" />;
}

type UploadItem = { id: string; name: string; phase: 'uploading' | 'processing' | 'done' | 'failed'; error?: string; docId?: string };

interface UploadDeps {
  setUploadQueue: React.Dispatch<React.SetStateAction<UploadItem[]>>;
  uploadFile: ReturnType<typeof useFileUpload>['uploadFile'];
  invalidateDocuments: () => void;
  processDocument: (id: string) => Promise<unknown>;
  messages: { uploadFailed: string; recordNotCreated: string; insufficientCredits: string; unknownError: string };
}

/** Uploads one scannable file, creates its document, scans it where the edition has OCR, and tracks its line in the queue. */
async function uploadAcceptedFile(picked: File, deps: UploadDeps): Promise<void> {
  const { setUploadQueue, messages } = deps;
  // A typeless file only got here as a .pdf; give it the type storage expects.
  const file = picked.type ? picked : new File([picked], picked.name, { type: 'application/pdf' });
  const queueId = `${Date.now()}-${file.name}`;
  const patch = (changes: Partial<UploadItem>) =>
    setUploadQueue((q) => q.map((it) => (it.id === queueId ? { ...it, ...changes } : it)));
  setUploadQueue((q) => [...q, { id: queueId, name: file.name, phase: 'uploading' }]);

  try {
    const uploaded = await deps.uploadFile(file);
    if (!uploaded) {
      patch({ phase: 'failed', error: messages.uploadFailed });
      return;
    }

    const created = await accountingApi.createDocument({
      fileName: uploaded.fileName,
      fileKey: uploaded.fileKey,
      mimeType: uploaded.mimeType,
      fileSize: uploaded.fileSize,
      source: 'upload',
    });

    const docId = created?.data?.id;
    if (!docId) {
      patch({ phase: 'failed', error: messages.recordNotCreated });
      return;
    }

    deps.invalidateDocuments();
    // Editions without OCR keep the upload as a pending document to book by hand.
    if (isFeatureAvailable('books-ocr')) {
      patch({ phase: 'processing' });
      await deps.processDocument(docId);
    }

    patch({ phase: 'done', docId });
    // A finished upload is in the list now: its line goes after a moment (a failed one stays to be read).
    setTimeout(() => setUploadQueue((q) => q.filter((it) => it.id !== queueId)), UPLOAD_DONE_VISIBLE_MS);
  } catch (err) {
    const message = processErrorMessage(err, { insufficientCredits: messages.insufficientCredits, fallback: messages.unknownError });
    patch({ phase: 'failed', error: message });
  }
}

export default function DocumentInboxPage() {
  const { formatMoney: fmt } = useCurrentEntityCurrency();
  const { t } = useI18n();
  const st = useTranslations();
  const td = t.accounting.documents;

  const filterConfigs: FilterConfig[] = [
    {
      field: 'status',
      label: td.statusFilter,
      options: [
        { value: 'pending', label: td.pending },
        { value: 'processing', label: td.processing },
        { value: 'processed', label: td.processed },
        { value: 'linked', label: td.linked },
        { value: 'rejected', label: td.rejected },
        { value: 'failed', label: td.failed },
      ],
    },
  ];

  const statusLabels: Record<string, string> = {
    pending: td.pending,
    processing: td.processing,
    processed: td.processed,
    review: td.review,
    linked: td.linked,
    rejected: td.rejected,
    failed: td.failed,
  };

  function statusChip(status: string) {
    const tone = DOCUMENT_STATUS_TONES[status];
    return (
      <StatusChip status={status} tone={tone}>
        {status === 'processing' ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
        {statusLabels[status] ?? status}
      </StatusChip>
    );
  }

  const [filters, setFilters] = useState<ActiveFilter[]>([]);
  const statusFilter =
    filters.find((f) => f.field === 'status' && f.operator === 'is')?.value ?? 'all';

  const qc = useQueryClient();

  // Editions with `books-receipts` page the entity's documents and count them on the server; the others keep the first 100.
  const receipts = isFeatureAvailable('books-receipts');
  const router = useRouter();
  const pagedDocuments = useEntityDocuments(statusFilter === 'all' ? undefined : statusFilter);
  const pagedStats = useEntityDocumentStats();
  const documentsQuery = useQuery({
    queryKey: accountingKeys.documents.list(statusFilter === 'all' ? undefined : { status: statusFilter }),
    queryFn: () => accountingApi.listDocuments(statusFilter === 'all' ? undefined : { status: statusFilter }),
    enabled: !receipts,
    refetchInterval: (query) => {
      const data = query.state.data as { data?: DocumentRow[] } | undefined;
      const anyProcessing = data?.data?.some((d) => d.status === 'processing');
      return anyProcessing ? 2000 : false;
    },
  });
  const statsQuery = useQuery({
    queryKey: accountingKeys.documents.stats(),
    queryFn: () => accountingApi.getDocumentStats(),
    enabled: !receipts,
  });

  const [selectedDoc, setSelectedDoc] = useState<DocumentRow | null>(null);
  // A bill or invoice the document became stacks as a panel, synced to `?stack=`.
  useObjectPanelUrlSync('/weldbooks/documents');
  // `?document=<id>` (a link from a bill or a bank transaction) opens that document's dialog.
  useOpenDocumentFromUrl(receipts, router, setSelectedDoc);
  const [supplierDialog, setSupplierDialog] = useState<DocumentRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DocumentRow | null>(null);
  const [uploadQueue, setUploadQueue] = useState<UploadItem[]>([]);
  const ocrAvailable = isFeatureAvailable('books-ocr');

  const processDoc = useMutation({
    mutationFn: (id: string) => accountingApi.processDocument(id),
    // A failed scan still moved the document to "failed" on the server.
    onError: () => {
      void qc.invalidateQueries({ queryKey: accountingKeys.documents.all });
      void qc.invalidateQueries({ queryKey: accountingKeys.documents.stats() });
    },
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: accountingKeys.documents.all });
      void qc.invalidateQueries({ queryKey: accountingKeys.documents.stats() });
      const processed = res?.data as { id?: string } | undefined;
      if (processed?.id) {
        accountingApi
          .getDocument(processed.id)
          .then((full) => {
            if (full?.data) setSelectedDoc(full.data as unknown as DocumentRow);
          })
          // Refreshing the open detail is best-effort; the list was already invalidated.
          .catch(() => {});
      }
    },
  });

  const rejectDoc = useMutation({
    mutationFn: (id: string) => accountingApi.rejectDocument(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: accountingKeys.documents.all });
      void qc.invalidateQueries({ queryKey: accountingKeys.documents.stats() });
      setSelectedDoc(null);
    },
  });

  const deleteDoc = useMutation({
    mutationFn: (id: string) => accountingApi.deleteDocument(id),
    onSuccess: (_res, id) => {
      void qc.invalidateQueries({ queryKey: accountingKeys.documents.all });
      void qc.invalidateQueries({ queryKey: accountingKeys.documents.stats() });
      setDeleteTarget(null);
      setSelectedDoc((current) => (current?.id === id ? null : current));
      // Its upload line goes with it.
      setUploadQueue((q) => q.filter((item) => item.docId !== id));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : st('sweep.weldbooks.common.unknownError'));
    },
  });

  /** Re-runs the scan of a pending or failed document, with the failure as a toast. */
  const retryDoc = (id: string) => {
    processDoc.mutate(id, {
      onError: (err) => toast.error(processErrorMessage(err, { insufficientCredits: td.insufficientCredits, fallback: st('sweep.weldbooks.common.unknownError') })),
    });
  };

  const rematchDoc = useMutation({
    mutationFn: (id: string) => accountingApi.rematchDocument(id),
    onSuccess: async (_res, id) => {
      void qc.invalidateQueries({ queryKey: accountingKeys.documents.all });
      const full = await accountingApi.getDocument(id);
      if (full?.data) setSelectedDoc(full.data as unknown as DocumentRow);
    },
  });

  // ------------ Upload wiring ------------
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const fileUpload = useFileUpload({
    folder: 'weldbooks/documents',
    entityType: 'accounting_document',
    isPublic: false,
  });

  const handleFiles = useCallback(async (files: File[]) => {
    const accepted = files.filter(isScannableFile);
    const rejected = files.filter((f) => !isScannableFile(f));
    if (rejected.length > 0) {
      setUploadQueue((q) => [
        ...q,
        ...rejected.map((f) => ({
          id: `${Date.now()}-${f.name}`,
          name: f.name,
          phase: 'failed' as const,
          error: td.unsupportedFileType,
        })),
      ]);
    }

    for (const picked of accepted) {
      await uploadAcceptedFile(picked, {
        setUploadQueue,
        uploadFile: fileUpload.uploadFile,
        invalidateDocuments: () => void qc.invalidateQueries({ queryKey: accountingKeys.documents.all }),
        processDocument: (id) => processDoc.mutateAsync(id),
        messages: {
          uploadFailed: st('sweep.weldbooks.documents.uploadFailed'),
          recordNotCreated: st('sweep.weldbooks.documents.recordNotCreated'),
          insufficientCredits: td.insufficientCredits,
          unknownError: st('sweep.weldbooks.common.unknownError'),
        },
      });
    }
  }, [fileUpload, processDoc, qc, st, td]);

  const onSelectFiles = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    if (picked.length > 0) void handleFiles(picked);
    e.target.value = '';
  }, [handleFiles]);

  // ------------ Data binding ------------
  const documents = (
    receipts ? (pagedDocuments.data?.items ?? []) : (documentsQuery.data?.data ?? [])
  ) as unknown as DocumentRow[];
  const stats = (receipts ? pagedStats.data : statsQuery.data?.data) ?? [];
  const isLoading = receipts ? pagedDocuments.isLoading : documentsQuery.isLoading;
  const totalCount = receipts ? (pagedDocuments.data?.totalCount ?? documents.length) : documents.length;

  /** A document still to check opens the review screen where the edition has it; the rest open their dialog. */
  const openDocument = (doc: DocumentRow) => {
    if (!canOpenDocument(doc)) return;
    if (receipts && doc.status !== 'linked' && doc.status !== 'rejected') router.push(reviewPath(doc.id));
    else setSelectedDoc(doc);
  };

  // Group by processing status, most-actionable first. Only shown while no
  // status filter is active — otherwise the lone group header is redundant.
  // The trailing "other" group is an explicit catch-all: EntityList drops
  // items matching no group, so any status outside the known set stays visible here.
  const knownDocStatuses = new Set(['pending', 'processing', 'review', 'processed', 'linked', 'rejected', 'failed']);
  const groups: GroupConfig<DocumentRow>[] | undefined =
    statusFilter === 'all'
      ? [
          { id: 'pending', label: td.groupPending, sortOrder: 1, filter: (d) => d.status === 'pending' },
          { id: 'processing', label: td.groupProcessing, sortOrder: 2, filter: (d) => d.status === 'processing' },
          { id: 'review', label: td.groupReview, sortOrder: 3, filter: (d) => d.status === 'review' },
          { id: 'processed', label: td.groupProcessed, sortOrder: 4, filter: (d) => d.status === 'processed' },
          { id: 'linked', label: td.groupLinked, sortOrder: 5, filter: (d) => d.status === 'linked' },
          { id: 'failed', label: td.groupFailed, sortOrder: 6, filter: (d) => d.status === 'failed' },
          { id: 'rejected', label: td.groupRejected, sortOrder: 7, filter: (d) => d.status === 'rejected' },
          { id: 'other', label: td.groupOther, sortOrder: 8, filter: (d) => !knownDocStatuses.has(d.status) },
        ]
      : undefined;

  const columns: ColumnDef<DocumentRow>[] = [
    {
      id: 'fileName',
      header: td.colFileName,
      // Narrow list (a phone, a panel open beside it): the name, the amount and the status stay, the rest follows as there is room.
      width: 'min-w-0 flex-1 gap-2 @3xl/list:min-w-[180px]',
      render: (doc) => <RowTitle>{doc.fileName}</RowTitle>,
    },
    {
      id: 'type',
      header: td.colType,
      width: 'hidden shrink-0 @5xl/list:flex w-[120px]',
      render: (doc) => <RowText>{documentCodeLabel(doc.type, td.typeLabels)}</RowText>,
    },
    {
      id: 'source',
      header: td.colSource,
      width: 'hidden shrink-0 @6xl/list:flex w-[100px]',
      render: (doc) => <RowText>{documentCodeLabel(doc.source, td.sourceLabels)}</RowText>,
    },
    {
      id: 'vendor',
      header: td.colSupplierDetected,
      width: 'hidden shrink-0 @5xl/list:flex w-[200px]',
      render: (doc) => <ContactCell name={doc.ocrResult?.vendor?.name} />,
    },
    {
      id: 'amount',
      header: td.colAmountDetected,
      width: 'shrink-0 w-[120px]',
      render: (doc) => {
        const total = doc.ocrResult?.total;
        return <RowAmount>{total != null ? fmt(total) : null}</RowAmount>;
      },
    },
    {
      id: 'status',
      header: td.colStatus,
      width: 'shrink-0 w-[120px]',
      render: (doc) => statusChip(doc.status),
    },
    {
      id: 'actions',
      header: '',
      width: 'hidden shrink-0 @2xl/list:flex w-[112px] justify-end gap-1',
      render: (doc) => (
        <>
          {RESCANNABLE_STATUSES.has(doc.status) && isFeatureAvailable('books-ocr') && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 w-7 p-0"
              onClick={() => retryDoc(doc.id)}
              disabled={processDoc.isPending}
              title={doc.status === 'failed' ? td.retryProcessing : td.processWithOcr}
              aria-label={doc.status === 'failed' ? td.retryProcessing : td.processWithOcr}
            >
              {doc.status === 'failed' ? <RotateCcw className="h-4 w-4" /> : <Scan className="h-4 w-4" />}
            </Button>
          )}
          {canOpenDocument(doc) && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 w-7 p-0"
              onClick={() => openDocument(doc)}
              title={doc.ocrResult ? td.viewOcrResult : td.openDocument}
              aria-label={doc.ocrResult ? td.viewOcrResult : td.openDocument}
            >
              <Eye className="h-4 w-4" />
            </Button>
          )}
          {doc.status !== 'linked' && doc.status !== 'processing' && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
              onClick={() => setDeleteTarget(doc)}
              title={td.deleteDocument}
              aria-label={td.deleteDocument}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
        </>
      ),
    },
  ];

  return (
    // The whole page is a drop target for invoice PDFs and images; the toolbar's upload button opens the picker.
    <DropArea onDrop={(files) => void handleFiles(files)} className="min-h-full" data-testid="inbox-drop-area">
      <DropAreaOverlay
        icon={<Upload className="h-8 w-8 text-muted-foreground" aria-hidden />}
        title={t.weldbooksReceipts.inbox.dropTitle}
        description={t.weldbooksReceipts.inbox.dropDescription}
      />
      <input
        ref={fileInputRef}
        type="file"
        accept={ACCEPTED_TYPES}
        multiple
        onChange={onSelectFiles}
        className="hidden"
      />

      {receipts && <InboxAddressCard />}

      {uploadQueue.length > 0 && (
        <div className="space-y-1 px-4 pt-3">
          {uploadQueue.slice(-5).map((item) => (
            <div key={item.id} className="flex items-center justify-between text-xs bg-muted/40 rounded px-2 py-1">
              <span className="truncate max-w-[60%]">{item.name}</span>
              <span className="flex items-center gap-1">
                {item.phase === 'uploading' && <><Loader2 className="h-3 w-3 animate-spin" />{td.phaseUploading}</>}
                {item.phase === 'processing' && <><Loader2 className="h-3 w-3 animate-spin" />{td.phaseProcessing}</>}
                {item.phase === 'done' && <span className="text-green-700">{td.phaseDone}</span>}
                {item.phase === 'failed' && <span className="text-destructive">{td.phaseFailed}{item.error ? `: ${item.error}` : ''}</span>}
              </span>
            </div>
          ))}
        </div>
      )}

      {stats.length > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 px-4 pt-3 pb-1">
          {stats.map((s) => (
            <Card
              key={s.status}
              className="cursor-pointer py-3 hover:border-primary/50"
              onClick={() =>
                setFilters([
                  { id: `f-${s.status}`, field: 'status', operator: 'is', value: s.status },
                ])
              }
            >
              <CardContent className="px-4">
                <p className="text-xs text-muted-foreground">{statusLabels[s.status] ?? s.status}</p>
                <p className="text-xl font-semibold">{s.count}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {!ocrAvailable && documents.length > 0 && (
        <div className="px-4 pt-3">
          <InfoBanner variant="info" title={td.noOcrTitle}>
            {td.noOcrHint}
          </InfoBanner>
        </div>
      )}

      <WeldbooksEntityList<DocumentRow>
        items={documents}
        isLoading={isLoading}
        load={receipts ? pagedDocuments : documentsQuery}
        columns={columns}
        searchFields={['fileName']}
        searchPlaceholder={td.searchPlaceholder}
        onRowClick={openDocument}
        getRowLabel={(doc) => doc.fileName}
        groups={groups}
        filters={filterConfigs}
        activeFilters={filters}
        onFiltersChange={setFilters}
        createButton={{ label: td.uploadInvoice, onClick: () => fileInputRef.current?.click() }}
        emptyState={{
          icon: (
            <EmptyStateIllustration>
              <FileText className="h-10 w-10 text-muted-foreground/60" strokeWidth={1.5} />
            </EmptyStateIllustration>
          ),
          title: td.noDocumentsInbox,
          description: td.emptyDescription,
          action: { label: td.uploadInvoice, onClick: () => fileInputRef.current?.click() },
        }}
      />

      {receipts && documents.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-4" data-testid="inbox-paging">
          <p className="text-xs text-muted-foreground" role="status">
            {t.weldbooksReceipts.inbox.shown.replace('{shown}', String(documents.length)).replace('{total}', String(totalCount))}
          </p>
          {pagedDocuments.hasNextPage && (
            <Button
              variant="outline"
              size="sm"
              disabled={pagedDocuments.isFetchingNextPage}
              onClick={() => void pagedDocuments.fetchNextPage()}
            >
              {pagedDocuments.isFetchingNextPage ? t.weldbooksReceipts.inbox.loadingMore : t.weldbooksReceipts.inbox.loadMore}
            </Button>
          )}
        </div>
      )}

      {/* OCR Result Preview Dialog */}
      <Dialog open={!!selectedDoc} onOpenChange={(open) => !open && setSelectedDoc(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <DocumentTitleIcon doc={selectedDoc} />
              {selectedDoc?.ocrResult ? `${td.ocrResult} — ` : ''}{selectedDoc?.fileName}
            </DialogTitle>
          </DialogHeader>
          {selectedDoc && <LinkedRecordChip doc={selectedDoc} onBeforeOpen={() => setSelectedDoc(null)} />}
          {selectedDoc && <DocumentDialogBody doc={selectedDoc} ocrAvailable={ocrAvailable} td={td} />}
          {selectedDoc?.fileKey && isImageDocument(selectedDoc) && (
            <img
              src={documentFileUrl(selectedDoc.fileKey)}
              alt={td.previewAlt.replace('{name}', selectedDoc.fileName)}
              className="max-h-[50vh] w-full rounded-md border object-contain"
            />
          )}
          {selectedDoc ? <DocumentChatSection documentId={selectedDoc.id} name={selectedDoc.fileName} /> : null}
          {selectedDoc?.fileKey && (
            <div>
              <Button variant="link" className="h-auto p-0" asChild>
                <a href={documentFileUrl(selectedDoc.fileKey)} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="h-4 w-4 mr-1" />
                  {td.openFile}
                </a>
              </Button>
            </div>
          )}
          {selectedDoc && (
            <DialogFooter className="gap-2 sm:justify-between">
              <div className="flex gap-2">
                {selectedDoc.ocrResult ? (
                  <Button
                    variant="ghost"
                    onClick={() => rejectDoc.mutate(selectedDoc.id)}
                    disabled={rejectDoc.isPending || selectedDoc.status === 'rejected'}
                  >
                    <Ban className="h-4 w-4 mr-1" />
                    {td.reject}
                  </Button>
                ) : null}
                {selectedDoc.status !== 'linked' && (
                  <Button variant="ghost" onClick={() => setDeleteTarget(selectedDoc)}>
                    <Trash2 className="h-4 w-4 mr-1" />
                    {td.deleteDocument}
                  </Button>
                )}
              </div>
              <div className="flex gap-2">
                {!selectedDoc.matchedContactId && selectedDoc.ocrResult?.vendor?.name && (
                  <Button variant="outline" onClick={() => setSupplierDialog(selectedDoc)}>
                    <UserPlus className="h-4 w-4 mr-1" />
                    {td.createSupplier}
                  </Button>
                )}
                {!selectedDoc.ocrResult && RESCANNABLE_STATUSES.has(selectedDoc.status) && isFeatureAvailable('books-ocr') && (
                  <Button
                    variant="outline"
                    onClick={() => retryDoc(selectedDoc.id)}
                    disabled={processDoc.isPending}
                  >
                    {processDoc.isPending ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <RotateCcw className="h-4 w-4 mr-1" />}
                    {td.retryProcessing}
                  </Button>
                )}
                {selectedDoc.status !== 'linked' && (
                  <CreateBillButton
                    doc={selectedDoc}
                    label={createBillLabel(documentState(selectedDoc, ocrAvailable), td)}
                    icon={selectedDoc.ocrResult ? Receipt : PencilLine}
                  />
                )}
              </div>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>

      {/* Create supplier from OCR dialog */}
      <CreateSupplierFromOcrDialog
        doc={supplierDialog}
        onClose={() => setSupplierDialog(null)}
        onCreated={async () => {
          if (supplierDialog) {
            await rematchDoc.mutateAsync(supplierDialog.id);
          }
          setSupplierDialog(null);
          void qc.invalidateQueries({ queryKey: accountingKeys.customers.all });
        }}
        td={td}
      />

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{td.deleteConfirmTitle}</AlertDialogTitle>
            <AlertDialogDescription>
              {td.deleteConfirmDescription.replace('{name}', deleteTarget?.fileName ?? '')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{td.cancel}</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteDoc.isPending}
              onClick={(e) => {
                // Keep the dialog open until the delete has gone through.
                e.preventDefault();
                if (deleteTarget) deleteDoc.mutate(deleteTarget.id);
              }}
            >
              {deleteDoc.isPending ? td.deleting : td.deleteDocument}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DropArea>
  );
}

/** The button that opens the bill form for the document, named after what it starts from. */
function createBillLabel(state: DocumentState, td: DocumentsTranslations): string {
  if (state === 'ocr') return td.createBill;
  if (state === 'failed') return td.enterManually;
  return td.createBillFromDocument;
}

/** The OCR result of the document, or why there is none and what to do instead. */
/**
 * A linked document shows the record it became (a bill or an invoice) as a chip.
 * The dialog closes first: it is modal and would cover the panel the chip stacks.
 */
function LinkedRecordChip({
  doc,
  onBeforeOpen,
}: Readonly<{ doc: DocumentRow; onBeforeOpen: () => void }>) {
  const { t } = useI18n();
  const tl = t.accounting.recordLinks;
  const link = useRecordLink();
  const isBill = doc.linkedEntityType === 'bill';
  const isInvoice = doc.linkedEntityType === 'invoice';
  const linkedId = doc.linkedEntityId ?? '';
  const bill = useAccountingBill(isBill ? linkedId : '').data?.data;
  const invoice = useAccountingInvoice(isInvoice ? linkedId : '').data?.data;
  if (!linkedId || (!isBill && !isInvoice)) return null;
  const target = link({ type: isBill ? 'bill' : 'invoice', id: linkedId });
  const label = isBill
    ? (bill?.billNumber ?? tl.billFallback)
    : (invoice?.invoiceNumber ?? tl.invoiceFallback);
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted-foreground">{tl.linkedTo}</span>
      <RecordChip
        label={label}
        icon={Receipt}
        href={target.href}
        onOpen={() => {
          onBeforeOpen();
          target.onOpen();
        }}
      />
    </div>
  );
}

function DocumentDialogBody({
  doc,
  ocrAvailable,
  td,
}: Readonly<{ doc: DocumentRow; ocrAvailable: boolean; td: DocumentsTranslations }>) {
  const state = documentState(doc, ocrAvailable);
  if (state === 'ocr' && doc.ocrResult) {
    return <OcrResultView result={doc.ocrResult} matchedContactId={doc.matchedContactId ?? null} td={td} />;
  }
  if (state === 'failed') {
    return <InfoBanner variant="danger">{td.failedHint}</InfoBanner>;
  }
  if (state === 'noOcr') {
    return (
      <InfoBanner variant="info" title={td.noOcrTitle}>
        {td.noOcrHint}
      </InfoBanner>
    );
  }
  return <InfoBanner variant="neutral">{td.notScannedHint}</InfoBanner>;
}

/**
 * Opens the bill form for a document: pre-filled from its OCR result, or empty
 * (entered by hand) without one. Either way the bill is linked to it.
 */
function CreateBillButton({
  doc,
  label,
  icon: Icon = Receipt,
}: Readonly<{ doc: DocumentRow; label: string; icon?: typeof Receipt }>) {
  const navigate = useNavigate();
  return (
    <Button
      onClick={() => {
        void navigate({ to: '/weldbooks/bills/add', search: { fromDocument: doc.id } });
      }}
    >
      <Icon className="h-4 w-4 mr-1" />
      {label}
    </Button>
  );
}

function CreateSupplierFromOcrDialog({
  doc,
  onClose,
  onCreated,
  td,
}: Readonly<{
  doc: DocumentRow | null;
  onClose: () => void;
  onCreated: () => void;
  td: DocumentsTranslations;
}>) {
  const vendor = doc?.ocrResult?.vendor ?? ({} as Partial<OcrVendor>);
  const [name, setName] = useState(vendor.name ?? '');
  const [vatNumber, setVatNumber] = useState(vendor.taxNumber ?? '');
  const [registrationNumber, setRegistrationNumber] = useState(vendor.kvkNumber ?? '');
  const [iban, setIban] = useState(vendor.iban ?? '');
  const [address, setAddress] = useState(vendor.address ?? '');

  const lastDocId = useRef<string | null>(null);
  if (doc && doc.id !== lastDocId.current) {
    lastDocId.current = doc.id;
    setName(vendor.name ?? '');
    setVatNumber(vendor.taxNumber ?? '');
    setRegistrationNumber(vendor.kvkNumber ?? '');
    setIban(vendor.iban ?? '');
    setAddress(vendor.address ?? '');
  }

  const create = useMutation({
    mutationFn: (payload: Record<string, unknown>) => accountingApi.createCustomer(payload),
    onSuccess: () => onCreated(),
  });

  if (!doc) return null;

  return (
    <Dialog open={!!doc} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{td.createSupplierFromOcr}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="sup-name">{td.supplierName}</Label>
            <Input id="sup-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="sup-vat">{td.supplierBtw}</Label>
              <Input id="sup-vat" value={vatNumber} onChange={(e) => setVatNumber(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="sup-kvk">{td.supplierKvk}</Label>
              <Input id="sup-kvk" value={registrationNumber} onChange={(e) => setRegistrationNumber(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="sup-iban">{td.supplierIban}</Label>
            <Input id="sup-iban" value={iban} onChange={(e) => setIban(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="sup-address">{td.supplierAddress}</Label>
            <Input id="sup-address" value={address} onChange={(e) => setAddress(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            <X className="h-4 w-4 mr-1" />
            {td.cancel}
          </Button>
          <Button
            disabled={!name || create.isPending}
            onClick={() =>
              create.mutate({
                name,
                role: 'supplier',
                taxNumber: vatNumber || null,
                registrationNumber: registrationNumber || null,
                iban: iban || null,
                billingAddress: address ? { line1: address } : null,
              })
            }
          >
            {create.isPending ? td.creating : td.createSupplier}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Pairs each item with a stable React key derived from its content plus an
 * occurrence counter, so identical rows still get unique keys without using
 * the array index.
 */
function withOccurrenceKeys<T>(items: readonly T[], base: (item: T) => string): Array<[string, T]> {
  const seen = new Map<string, number>();
  return items.map((item): [string, T] => {
    const b = base(item);
    const n = (seen.get(b) ?? 0) + 1;
    seen.set(b, n);
    return [`${b}#${n}`, item];
  });
}

function OcrResultView({ result, matchedContactId, td }: Readonly<{ result: OcrResult; matchedContactId: string | null; td: DocumentsTranslations }>) {
  const { formatMoney: fmt, formatDate } = useWeldbooksFormat();
  return (
    <div className="space-y-4">
      {/* Supplier */}
      <Card>
        <CardHeader className="pb-2 flex flex-row items-center justify-between">
          <CardTitle className="text-sm">{td.ocrSupplier}</CardTitle>
          {matchedContactId ? (
            <Badge className="bg-green-100 text-green-800 hover:bg-green-100">{td.ocrMatched}</Badge>
          ) : (
            <Badge variant="outline">{td.ocrNoMatch}</Badge>
          )}
        </CardHeader>
        <CardContent className="text-sm space-y-1">
          {result.vendor?.name && <p><strong>{td.ocrFieldName}</strong> {result.vendor.name}</p>}
          {result.vendor?.address && <p><strong>{td.ocrFieldAddress}</strong> {result.vendor.address}</p>}
          {result.vendor?.taxNumber && <p><strong>{td.ocrFieldBtw}</strong> {result.vendor.taxNumber}</p>}
          {result.vendor?.kvkNumber && <p><strong>{td.ocrFieldKvk}</strong> {result.vendor.kvkNumber}</p>}
          {result.vendor?.iban && <p><strong>{td.ocrFieldIban}</strong> {result.vendor.iban}</p>}
        </CardContent>
      </Card>

      {/* Invoice details */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">{td.ocrInvoiceDetails}</CardTitle>
        </CardHeader>
        <CardContent className="text-sm grid grid-cols-2 gap-2">
          <p><strong>{td.ocrFieldNumber}</strong> {result.invoiceNumber ?? '-'}</p>
          <p><strong>{td.ocrFieldDate}</strong> <span className="tabular-nums">{formatDate(result.invoiceDate, '-')}</span></p>
          <p><strong>{td.ocrFieldDueDate}</strong> <span className="tabular-nums">{formatDate(result.dueDate, '-')}</span></p>
          <p><strong>{td.ocrFieldCurrency}</strong> {result.currency ?? '-'}</p>
          {result.paymentReference && <p><strong>{td.ocrFieldReference}</strong> {result.paymentReference}</p>}
          {result.iban && <p><strong>{td.ocrFieldPaymentIban}</strong> {result.iban}</p>}
        </CardContent>
      </Card>

      {/* Line items */}
      {result.lineItems?.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">{td.ocrLineItems}</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{td.ocrColDescription}</TableHead>
                  <TableHead className="text-right">{td.ocrColQty}</TableHead>
                  <TableHead className="text-right">{td.ocrColPrice}</TableHead>
                  <TableHead className="text-right">{td.ocrColVat}</TableHead>
                  <TableHead className="text-right">{td.ocrColTotal}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {withOccurrenceKeys(result.lineItems, (item) => `${item.description}|${item.total}`).map(([rowKey, item]) => (
                  <TableRow key={rowKey}>
                    <TableCell className="text-sm">{item.description}</TableCell>
                    <TableCell className="text-right text-sm">{item.quantity ?? '-'}</TableCell>
                    <TableCell className="text-right text-sm">{item.unitPrice != null ? fmt(item.unitPrice, result.currency) : '-'}</TableCell>
                    <TableCell className="text-right text-sm">{item.taxRate != null ? `${item.taxRate}%` : '-'}</TableCell>
                    <TableCell className="text-right text-sm">{item.total != null ? fmt(item.total, result.currency) : '-'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Totals */}
      <Card className="py-4">
        <CardContent className="space-y-2 text-sm">
          <div className="flex justify-between">
            <span>{td.ocrSubtotal}</span>
            <span>{result.subtotal != null ? fmt(result.subtotal, result.currency) : '-'}</span>
          </div>
          {withOccurrenceKeys(result.taxBreakdown ?? [], (tb) => `${tb.rate}|${tb.taxableAmount}`).map(([rowKey, tb]) => (
            <div key={rowKey} className="flex justify-between text-muted-foreground">
              <span>{td.ocrVatLine.replace('{rate}', String(tb.rate)).replace('{amount}', fmt(tb.taxableAmount, result.currency))}</span>
              <span>{fmt(tb.taxAmount, result.currency)}</span>
            </div>
          ))}
          <div className="flex justify-between">
            <span>{td.ocrTotalTax}</span>
            <span>{result.totalTax != null ? fmt(result.totalTax, result.currency) : '-'}</span>
          </div>
          <div className="flex justify-between font-semibold text-base border-t pt-2">
            <span>{td.ocrTotal}</span>
            <span>{result.total != null ? fmt(result.total, result.currency) : '-'}</span>
          </div>
        </CardContent>
      </Card>

      {/* Confidence */}
      {result.confidence && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">{td.ocrConfidence}</CardTitle>
          </CardHeader>
          <CardContent className="text-sm">
            <p>{td.ocrOverall} {Math.round((result.confidence.overall ?? 0) * 100)}%</p>
            {result.confidence.fields && Object.entries(result.confidence.fields).map(([field, score]) => (
              <p key={field} className="text-muted-foreground">
                {field}: {Math.round((score as number) * 100)}%
              </p>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
