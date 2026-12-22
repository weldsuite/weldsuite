import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { ShareDownload } from '@/app/welddrive/components/share-dialog';
import { newController } from '../editor/__tests__/harness';
import { DownloadMenu, SheetShareDialog } from './download-menu';

const files = vi.hoisted(() => ({ downloadCsv: vi.fn(), downloadXlsx: vi.fn() }));

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../files', () => files);
vi.mock('@/app/welddrive/components/share-dialog', () => ({
  ShareDialog: ({ onOpenChange, downloads }: { onOpenChange: (open: boolean) => void; downloads: ShareDownload[] }) => (
    <div>
      {downloads.map((d) => <button key={d.label} type="button" onClick={d.onSelect}>{d.label}</button>)}
      <button type="button" onClick={() => onOpenChange(false)}>close</button>
    </div>
  ),
}));

const wrapper = ({ children }: { children: ReactNode }) => <I18nProvider initialLanguage="en">{children}</I18nProvider>;

beforeEach(() => {
  vi.clearAllMocks();
  files.downloadCsv.mockReset();
  files.downloadXlsx.mockReset().mockResolvedValue(undefined);
});

describe('downloading a sheet', () => {
  it('writes the workbook as Excel, or the open tab as CSV', async () => {
    const ctl = newController();
    const user = userEvent.setup();
    render(<DownloadMenu controller={ctl} name="Budget" />, { wrapper });
    const pick = async (item: RegExp) => {
      await user.click(screen.getByRole('button'));
      await user.click(await screen.findByRole('menuitem', { name: item }));
    };
    await pick(/excel|xlsx/i);
    expect(files.downloadXlsx).toHaveBeenCalledWith(ctl.engine, 'Budget', ctl.options.locale);
    await pick(/csv/i);
    expect(files.downloadCsv).toHaveBeenCalledWith(ctl.engine, ctl.activeSheetId, 'Budget', ctl.options.locale);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('is in the Share dialog too, and says when it did not work', async () => {
    files.downloadXlsx.mockRejectedValue(new Error('no room'));
    files.downloadCsv.mockImplementation(() => {
      throw new Error('no room');
    });
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<SheetShareDialog controller={newController()} name="Budget" target={null} onClose={onClose} />, { wrapper });
    await user.click(screen.getByRole('button', { name: /excel|xlsx/i }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole('button', { name: /csv/i }));
    expect(toast.error).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole('button', { name: 'close' }));
    expect(onClose).toHaveBeenCalled();
  });
});
