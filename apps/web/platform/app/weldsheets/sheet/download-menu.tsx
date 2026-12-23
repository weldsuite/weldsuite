import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import { ShareDialog, type DriveShareTarget, type ShareDownload } from '@/app/welddrive/components/share-dialog';
import { useI18n } from '@/lib/i18n/provider';
import type { SheetController } from '../editor/model/sheet-controller';
import { downloadCsv, downloadXlsx } from '../files';

/**
 * The download choices: the workbook as Excel, or the open sheet as CSV,
 * written from the editor's workbook (so unsaved edits are in it). The Share
 * dialog lists them in its Export view.
 */
export function useSheetDownloads(controller: SheetController, name: string): ShareDownload[] {
  const { t } = useI18n();
  const tf = t.weldsheets.files;
  const locale = controller.options.locale;
  const failed = () => toast.error(tf.downloadFailed);

  const csv = () => {
    try {
      downloadCsv(controller.engine, controller.activeSheetId, name, locale);
    } catch {
      failed();
    }
  };

  return [
    {
      label: tf.xlsx,
      icon: <FileSpreadsheet className="text-green-600 dark:text-green-500" />,
      onSelect: () => void downloadXlsx(controller.engine, name, locale).catch(failed),
    },
    { label: tf.csv, icon: <FileText />, onSelect: csv },
  ];
}

/** A Download menu of its own, for a sheet that has no Share button. */
export function DownloadMenu({ controller, name }: { controller: SheetController; name: string }) {
  const { t } = useI18n();
  const label = t.weldsheets.files.download;
  const downloads = useSheetDownloads(controller, name);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {/* An icon button on a phone, so the title keeps its room. */}
        <Button variant="outline" size="sm" className="h-8 max-sm:w-8 max-sm:px-0" aria-label={label} title={label}>
          <Download className="sm:hidden" />
          <span className="max-sm:sr-only">{label}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {downloads.map((option) => (
          <DropdownMenuItem key={option.label} onSelect={option.onSelect}>
            {option.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The spreadsheet's Share dialog, with the download choices in its Export view. */
export function SheetShareDialog({
  controller,
  name,
  target,
  onClose,
}: {
  controller: SheetController;
  name: string;
  target: DriveShareTarget | null;
  onClose: () => void;
}) {
  const downloads = useSheetDownloads(controller, name);
  return <ShareDialog target={target} onOpenChange={(open) => !open && onClose()} downloads={downloads} />;
}
