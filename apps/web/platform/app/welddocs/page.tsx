import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { useCreateIntent } from '@/hooks/use-create-intent';
import { NewFileStrip } from '@/components/office-home/new-file-strip';
import { OfficeList } from '@/components/office-home/office-list';
import { TemplateStripCards } from '@/components/office-home/templates';
import { useI18n } from '@/lib/i18n/provider';
import { IMPORT_ACCEPT, IMPORT_MAX_BYTES } from './files';
import { docsOffice, useOpenDoc } from './office-app';
import { useDocList, useDocMutations, type DocMeta } from './store/use-doc-store';
import { WeldDocsHomeSkeleton } from './skeletons';
import { announceImport, announceImportFailure, useStoreImage } from './use-doc-files';
import { useDocTemplates } from './use-doc-templates';

const NO_DOCS: DocMeta[] = [];

/** WeldDocs home, laid out like WeldSheets' and WeldBoard's: a strip to start a document, then the standard list. */
export default function WeldDocsHome() {
  const { t } = useI18n();
  const th = t.welddocs.home;
  const docs = useDocList();
  const canCreate = useCan('docs:create');
  const importFile = useDocImport(useOpenDoc());
  const createBlank = docsOffice.useCreateBlank();
  useCreateIntent(createBlank, { ready: canCreate });

  if (docs.isLoading) return <WeldDocsHomeSkeleton />;

  return (
    <div className="flex w-full flex-col">
      {canCreate && (
        <NewFileStrip
          title={th.startNew}
          titleHidden
          blankLabel={th.blank}
          blankHint={th.blankHint}
          importLabel={th.importFile}
          importHint={th.importHint}
          accept={IMPORT_ACCEPT}
          onBlank={createBlank}
          onImport={(file) => void importFile(file)}
        >
          <DocTemplateCards />
        </NewFileStrip>
      )}
      <OfficeList app={docsOffice} files={docs.data ?? NO_DOCS} failed={docs.isError && !docs.data} onRetry={() => void docs.refetch()} onCreate={canCreate ? createBlank : undefined} />
    </div>
  );
}

/** Its own component, so the pages are laid out only for someone who can start one. */
function DocTemplateCards() {
  return <TemplateStripCards templates={useDocTemplates()} />;
}

/** Imports a picked file as a new document and opens it. */
function useDocImport(open: (doc: DocMeta) => void) {
  const i18n = useI18n();
  const { t, format } = i18n;
  const th = t.welddocs.home;
  const storeImage = useStoreImage();
  const { importFile } = useDocMutations();

  return async (file: File | undefined) => {
    if (!file) return;
    if (file.size > IMPORT_MAX_BYTES) {
      toast.error(format(th.importFailed, { name: file.name }));
      return;
    }
    const pending = toast.loading(format(th.importing, { name: file.name }));
    try {
      const { meta, warnings } = await importFile.mutateAsync({ fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()), storeImage });
      toast.dismiss(pending);
      announceImport(meta.name, warnings, i18n);
      open(meta);
    } catch (err) {
      toast.dismiss(pending);
      announceImportFailure(err, file.name, i18n);
    }
  };
}
