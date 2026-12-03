import type { ComponentProps } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SHEET_IMPORT_MAX_BYTES } from '@weldsuite/app-api-client/schemas/sheets';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { applyOp, EN_LOCALE, Engine, Sheet, Workbook, writeXlsx } from '@weldsuite/sheets-engine';
import type { DriveFilePickerDialog } from '@/app/welddrive/components/drive-file-picker-dialog';
import type { UnifiedFile } from '@/lib/api/domains/welddrive';
import { cellSelection } from '../editor/model/selection';
import { SheetController } from '../editor/model/sheet-controller';
import { ImportButton } from './import-file';

const toast = vi.hoisted(() => ({
  loading: vi.fn(() => 'reading'),
  dismiss: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
}));
vi.mock('sonner', () => ({ toast }));

const drive = vi.hoisted(() => ({
  file: { id: 'file_1', name: 'Stock.csv', fileSize: 20 } as UnifiedFile,
  fetchDriveFileContent: vi.fn<(id: string) => Promise<Response>>(),
}));
vi.mock('@/app/welddrive/components/drive-file-card', () => ({
  canOpenInWeldSheets: () => true,
  fetchDriveFileContent: drive.fetchDriveFileContent,
}));
// The real picker lists WeldDrive through the API; this one offers one file, an upload and a way out.
vi.mock('@/app/welddrive/components/drive-file-picker-dialog', () => ({
  DriveFilePickerDialog: ({ onConfirm, onClose, upload }: ComponentProps<typeof DriveFilePickerDialog>) => (
    <div role="dialog" aria-label="WeldDrive">
      <button type="button" onClick={() => void onConfirm([drive.file])}>
        Pick Stock.csv
      </button>
      <button type="button" onClick={() => upload?.onFiles([new File(['a,b\n1,2\n'], 'Upload.csv')])}>
        Upload
      </button>
      <button type="button" onClick={onClose}>
        Close picker
      </button>
    </div>
  ),
}));

beforeAll(() => {
  // Browsers read a picked file with Blob.arrayBuffer(); jsdom's Blob has no such method.
  if (!('arrayBuffer' in Blob.prototype)) {
    Object.defineProperty(Blob.prototype, 'arrayBuffer', {
      configurable: true,
      value(this: Blob) {
        return new Promise<ArrayBuffer>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as ArrayBuffer);
          reader.onerror = () => reject(reader.error);
          reader.readAsArrayBuffer(this);
        });
      },
    });
  }
});

beforeEach(() => {
  vi.clearAllMocks();
});

function setup({ fromDrive = false } = {}) {
  const controller = new SheetController(null, { locale: EN_LOCALE, formulaLocale: { decimal: '.' }, onOp: vi.fn() });
  controller.setInputs([{ sheetId: controller.activeSheetId, row: 0, col: 0, text: 'Name' }]);
  const user = userEvent.setup({ applyAccept: false });
  const { container } = render(
    <I18nProvider initialLanguage="en">
      <ImportButton controller={controller} drive={fromDrive} />
    </I18nProvider>,
  );
  const input = container.querySelector<HTMLInputElement>('input[type=file]');
  if (!input) throw new Error('no file input');
  return { controller, user, input };
}

const valueAt = (ctl: SheetController, row: number, col: number) => ctl.engine.getValue(ctl.activeSheetId, row, col);
const optionsDialog = () => screen.findByRole('dialog', { name: 'Import a file' });

describe('importing a file from the computer', () => {
  it('opens the file picker, previews the file and appends it under the data', async () => {
    const { controller, user, input } = setup();
    const pick = vi.spyOn(input, 'click');
    await user.click(screen.getByRole('button', { name: 'Import' }));
    expect(pick).toHaveBeenCalled();

    await user.upload(input, new File(['id;qty\n1;10\n'], 'Prices.csv', { type: 'text/csv' }));
    const dialog = await optionsDialog();
    expect(toast.loading).toHaveBeenCalledWith('Reading Prices.csv…');
    expect(toast.dismiss).toHaveBeenCalledWith('reading');
    expect(within(dialog).getByRole('radio', { name: 'Detect automatically' })).toBeChecked();
    expect(within(dialog).getByRole('table', { name: 'Preview' })).toHaveTextContent('idqty110');

    await user.click(within(dialog).getByRole('radio', { name: 'Append to sheet “Sheet1”' }));
    await user.click(within(dialog).getByRole('button', { name: 'Import data' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(toast.success).toHaveBeenCalledWith('Imported Prices.csv');
    expect(valueAt(controller, 1, 0)).toBe('id');
    expect(valueAt(controller, 2, 1)).toBe(10);
  });

  it('splits on a custom separator and keeps text as text, at the selected cell', async () => {
    const { controller, user, input } = setup();
    controller.select(cellSelection(4, 2));
    await user.upload(input, new File(['code|part\n007|1/2\n'], 'Codes.csv'));
    const dialog = await optionsDialog();

    await user.click(within(dialog).getByRole('radio', { name: 'Replace data at the selected cell (C5)' }));
    await user.click(within(dialog).getByRole('radio', { name: 'Custom' }));
    // No separator yet, so nothing to preview.
    expect(within(dialog).queryByRole('table')).not.toBeInTheDocument();
    await user.type(within(dialog).getByRole('textbox', { name: 'Custom separator' }), '|');
    expect(within(dialog).getByRole('table', { name: 'Preview' })).toHaveTextContent('codepart0071/2');
    await user.click(within(dialog).getByRole('checkbox', { name: 'Convert text to numbers, dates and formulas' }));
    await user.click(within(dialog).getByRole('button', { name: 'Import data' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(valueAt(controller, 5, 2)).toBe('007');
    expect(valueAt(controller, 5, 3)).toBe('1/2');
  });

  it('keeps the dialog open and says why when the file cannot go there', async () => {
    const { user, input } = setup();
    await user.upload(input, new File(['\n'], 'Blank.csv'));
    const dialog = await optionsDialog();
    await user.click(within(dialog).getByRole('radio', { name: 'Replace data at the selected cell (A1)' }));
    await user.click(within(dialog).getByRole('button', { name: 'Import data' }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Could not import Blank.csv', { description: 'The file has no data to import.' }),
    );
    expect(within(dialog).getByRole('button', { name: 'Import data' })).toBeEnabled();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('refuses a file over the size limit before reading it', async () => {
    const { user, input } = setup();
    const big = new File(['a'], 'Big.csv');
    Object.defineProperty(big, 'size', { value: SHEET_IMPORT_MAX_BYTES + 1 });
    await user.upload(input, big);
    expect(toast.error).toHaveBeenCalledWith('Could not import Big.csv', { description: expect.stringContaining('too large') });
    expect(toast.loading).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('says so when WeldSheets cannot open the file', async () => {
    const { user, input } = setup();
    await user.upload(input, new File([new Uint8Array([0xd0, 0xcf, 0x11])], 'Old.xls'));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Could not import Old.xls', { description: 'WeldSheets opens .xlsx, .csv and .tsv files.' }),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import' })).toBeEnabled();
  });

  it('takes the sheet asked for from an .xlsx, and says what the spreadsheet kept', async () => {
    const { controller, user, input } = setup();
    controller.apply({ type: 'patchNames', set: [{ name: 'Amounts', formula: 'Sheet1!$A$1' }] });
    const book = new Workbook();
    book.sheets.push(new Sheet('a', 'Prices'), new Sheet('b', 'Stock'));
    const engine = new Engine(book);
    applyOp(engine, { type: 'setCells', sheetId: 'a', cells: [[0, 0, { v: 'price' }]] });
    applyOp(engine, { type: 'setCells', sheetId: 'b', cells: [[0, 0, { v: 'stock' }]] });
    applyOp(engine, { type: 'patchNames', set: [{ name: 'Amounts', formula: 'Prices!$A$1' }] });
    await user.upload(input, new File([new Uint8Array(await writeXlsx(engine))], 'Book.xlsx'));

    const dialog = await optionsDialog();
    expect(within(dialog).getByRole('radio', { name: 'Insert as new sheets' })).toBeChecked();
    expect(within(dialog).queryByRole('radio', { name: 'Comma' })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('radio', { name: 'Replace sheet “Sheet1”' }));
    expect(within(dialog).getByRole('combobox', { name: 'Sheet to import' })).toHaveTextContent('Prices');
    await user.click(within(dialog).getByRole('radio', { name: 'Insert as new sheets' }));
    expect(within(dialog).queryByRole('combobox')).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Import data' }));

    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith('Imported Book.xlsx', {
        description: 'Not brought over: named ranges this spreadsheet already has.',
      }),
    );
    expect(controller.engine.workbook.sheets.map((s) => s.name)).toEqual(['Sheet1', 'Prices', 'Stock']);
  });

  it('shows no Import button on a spreadsheet that cannot be edited', () => {
    const controller = new SheetController(null, { locale: EN_LOCALE, formulaLocale: { decimal: '.' } });
    controller.setReadOnly(true);
    render(
      <I18nProvider initialLanguage="en">
        <ImportButton controller={controller} drive />
      </I18nProvider>,
    );
    expect(screen.queryByRole('button', { name: 'Import' })).not.toBeInTheDocument();
  });
});

describe('importing a file from WeldDrive', () => {
  it('reads the file chosen in the picker and adds it as a new sheet', async () => {
    const { controller, user } = setup({ fromDrive: true });
    drive.fetchDriveFileContent.mockResolvedValueOnce(new Response('a,b\n1,2\n'));
    await user.click(screen.getByRole('button', { name: 'Import' }));
    await user.click(within(screen.getByRole('dialog', { name: 'WeldDrive' })).getByRole('button', { name: 'Pick Stock.csv' }));

    const dialog = await optionsDialog();
    expect(drive.fetchDriveFileContent).toHaveBeenCalledWith('file_1');
    expect(toast.loading).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'WeldDrive' })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Import data' }));

    await waitFor(() => expect(controller.sheet.name).toBe('Stock'));
    expect(valueAt(controller, 1, 1)).toBe(2);
  });

  it('says so when WeldDrive cannot give the file', async () => {
    const { user } = setup({ fromDrive: true });
    drive.fetchDriveFileContent.mockResolvedValueOnce(new Response('', { status: 500 }));
    await user.click(screen.getByRole('button', { name: 'Import' }));
    await user.click(screen.getByRole('button', { name: 'Pick Stock.csv' }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Could not import Stock.csv', { description: 'The file could not be read from WeldDrive.' }),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('refuses a WeldDrive file over the size limit without downloading it', async () => {
    const { user } = setup({ fromDrive: true });
    drive.file = { ...drive.file, fileSize: SHEET_IMPORT_MAX_BYTES + 1 };
    try {
      await user.click(screen.getByRole('button', { name: 'Import' }));
      await user.click(screen.getByRole('button', { name: 'Pick Stock.csv' }));
      expect(toast.error).toHaveBeenCalledWith('Could not import Stock.csv', { description: expect.stringContaining('too large') });
      expect(drive.fetchDriveFileContent).not.toHaveBeenCalled();
    } finally {
      drive.file = { ...drive.file, fileSize: 20 };
    }
  });

  it('takes an upload from the picker, and closes when the picker does', async () => {
    const { user } = setup({ fromDrive: true });
    await user.click(screen.getByRole('button', { name: 'Import' }));
    await user.click(screen.getByRole('button', { name: 'Upload' }));
    const dialog = await optionsDialog();
    expect(within(dialog).getByText('Upload.csv')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await user.click(screen.getByRole('button', { name: 'Import' }));
    await user.click(screen.getByRole('button', { name: 'Close picker' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
