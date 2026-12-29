import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/app/weldbooks/fixed-assets/test-utils';
import { HrCustomFieldRows } from './custom-field-rows';
import type { HrFieldDefinition } from './format';

const toastError = vi.fn();
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: (message: string) => toastError(message) } }));

const onSave = vi.fn();
const onUpload = vi.fn();
const onDownload = vi.fn();

function show(field: Partial<HrFieldDefinition>, value: unknown, editable = true) {
  const full = { id: 'cf_1', name: 'Shirt size', slug: 'shirt', group: null, config: {}, options: null, required: false, ...field };
  return renderWithProviders(
    <HrCustomFieldRows
      fields={[full as HrFieldDefinition]}
      values={{ shirt: value }}
      people={undefined}
      canEdit={() => editable}
      onSave={onSave}
      onUpload={onUpload}
      onDownload={onDownload}
    />,
  );
}

const sizes = [
  { label: 'Large', value: 'l' },
  { label: 'Extra large', value: 'xl' },
];

describe('HrCustomFieldRows', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    onSave.mockResolvedValue({});
    onUpload.mockResolvedValue({});
    onDownload.mockResolvedValue(undefined);
  });

  it('picks an option, and shows its name', async () => {
    show({ fieldType: 'single_select', options: sizes }, 'l');
    await userEvent.click(screen.getByRole('button', { name: 'Shirt size' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Extra large' }));
    expect(onSave).toHaveBeenCalledWith('shirt', 'xl');
  });

  it('clears a field, but not a required one', async () => {
    const { unmount } = show({ fieldType: 'multi_select', options: sizes }, ['l']);
    await userEvent.click(screen.getByRole('button', { name: 'Large' }));
    expect(onSave).toHaveBeenCalledWith('shirt', null);
    unmount();

    onSave.mockClear();
    show({ fieldType: 'multi_select', options: sizes, required: true }, ['l']);
    await userEvent.click(screen.getByRole('button', { name: 'Large' }));
    expect(onSave).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith('"Shirt size" is required');
  });

  it('keeps a number within its bounds', async () => {
    show({ fieldType: 'number', config: { max: 10 } }, 4);
    await userEvent.click(screen.getByRole('button', { name: 'Shirt size' }));
    await userEvent.clear(screen.getByDisplayValue('4'));
    await userEvent.keyboard('11{Enter}');
    expect(onSave).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Shirt size' }));
    await userEvent.clear(screen.getByDisplayValue('4'));
    await userEvent.keyboard('7,5{Enter}');
    expect(onSave).toHaveBeenCalledWith('shirt', 7.5);
  });

  it('uploads, downloads and removes a file, and refuses a wrong one', async () => {
    const { unmount } = show({ fieldType: 'file' }, null);
    const input = screen.getByTestId('hr-field-file-shirt');
    const script = new File(['x'], 'run.exe', { type: 'application/x-msdownload' });
    await userEvent.setup({ applyAccept: false }).upload(input, script);
    expect(onUpload).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalled();

    const pdf = new File(['x'], 'permit.pdf', { type: 'application/pdf' });
    await userEvent.upload(input, pdf);
    expect(onUpload).toHaveBeenCalledWith({ fieldId: 'cf_1', file: pdf });
    unmount();

    show({ fieldType: 'file' }, { name: 'permit.pdf', contentType: 'application/pdf', size: 1 });
    await userEvent.click(screen.getByRole('button', { name: 'Download permit.pdf' }));
    expect(onDownload).toHaveBeenCalledWith({ fieldId: 'cf_1', fileName: 'permit.pdf' });
    await userEvent.click(screen.getByRole('button', { name: 'Remove file' }));
    expect(onSave).toHaveBeenCalledWith('shirt', null);
  });

  it('only shows the value to someone who may not edit it', () => {
    show({ fieldType: 'single_select', options: sizes }, 'xl', false);
    expect(screen.getByText('Extra large')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
