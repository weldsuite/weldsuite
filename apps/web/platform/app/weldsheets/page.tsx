import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { SHEET_IMPORT_MAX_BYTES } from '@weldsuite/app-api-client/schemas/sheets';
import { NewFileStrip } from '@/components/office-home/new-file-strip';
import { OfficeList } from '@/components/office-home/office-list';
import { TemplateStripCards } from '@/components/office-home/templates';
import { useCreateIntent } from '@/hooks/use-create-intent';
import { useI18n } from '@/lib/i18n/provider';
import { IMPORT_ACCEPT } from './files';
import { sheetsOffice, useOpenSheet } from './office-app';
import { WeldSheetsHomeSkeleton } from './skeletons';
import { useSheetList, useSheetMutations, type SheetMeta } from './store/use-sheet-store';
import { announceImport, announceImportFailure, fileLocale } from './use-sheet-files';
import { useSheetTemplates } from './use-sheet-templates';

const NO_SHEETS: SheetMeta[] = [];

/** WeldSheets home, laid out like WeldDocs' and WeldBoard's: a strip to start a spreadsheet, then the standard list. */
export default function WeldSheetsHome() {
  const { t } = useI18n();
  const th = t.weldsheets.home;
  const tf = t.weldsheets.files;
  const sheets = useSheetList();
  const canCreate = useCan('sheets:create');
  const importFile = useSheetImport(useOpenSheet());
  const createBlank = sheetsOffice.useCreateBlank();
  useCreateIntent(createBlank, { ready: canCreate });

  if (sheets.isLoading) return <WeldSheetsHomeSkeleton />;

  return (
    <div className="flex w-full flex-col">
      {canCreate && (
        <NewFileStrip
          title={th.startNew}
          titleHidden
          blankLabel={th.blank}
          blankHint={th.blankHint}
          importLabel={tf.importFile}
          importHint={tf.importHint}
          accept={IMPORT_ACCEPT}
          onBlank={createBlank}
          onImport={(file) => void importFile(file)}
        >
          <SheetTemplateCards />
        </NewFileStrip>
      )}
      <OfficeList
        app={sheetsOffice}
        files={sheets.data ?? NO_SHEETS}
        failed={sheets.isError && !sheets.data}
        onRetry={() => void sheets.refetch()}
        onCreate={canCreate ? createBlank : undefined}
      />
    </div>
  );
}

/** Its own component, so the sheets are drawn only for someone who can start one. */
function SheetTemplateCards() {
  return <TemplateStripCards templates={useSheetTemplates()} />;
}

/** Imports a picked file as a new spreadsheet and opens it. */
function useSheetImport(open: (sheet: SheetMeta) => void) {
  const { t, format, language } = useI18n();
  const tf = t.weldsheets.files;
  const { importFile } = useSheetMutations();

  return async (file: File | undefined) => {
    if (!file) return;
    if (file.size > SHEET_IMPORT_MAX_BYTES) {
      toast.error(format(tf.failed, { name: file.name }), { description: tf.tooLarge });
      return;
    }
    const pending = toast.loading(format(tf.importing, { name: file.name }));
    try {
      const { meta, warnings } = await importFile.mutateAsync({ file, locale: fileLocale(language) });
      toast.dismiss(pending);
      announceImport(meta.name, warnings, tf, format);
      open(meta);
    } catch (err) {
      toast.dismiss(pending);
      announceImportFailure(err, file.name, tf, format);
    }
  };
}
