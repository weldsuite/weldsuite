import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { en } from '@weldsuite/i18n/locales/en';

const state = vi.hoisted(() => ({
  run: vi.fn(),
  isActive: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@weldsuite/ui/lib/editor-commands', () => ({
  runEditorCommand: state.run,
  isEditorCommandActive: state.isActive,
}));
vi.mock('sonner', () => ({ toast: state.toast }));

import { installPointerPolyfills, renderWithProviders } from '@/app/weldbooks/banking/feeds/test-support';
import { SignatureContentEditor } from './signature-content-editor';
import { SignatureImageError } from './use-signature-image-upload';

const ts = en.settings.weldmail.signatures;
const toolbar = en.mail.toolbar;

function renderEditor({
  onUploadImage = vi.fn(async (file: File) => `https://storage.test/${file.name}`),
  isUploading = false,
}: { onUploadImage?: (file: File) => Promise<string>; isUploading?: boolean } = {}) {
  const editorRef = createRef<HTMLDivElement>();
  renderWithProviders(
    <>
      <span id="label">Signature</span>
      <span id="hint">Shown at the end of your emails</span>
      <SignatureContentEditor
        editorRef={editorRef}
        labelId="label"
        hintId="hint"
        onUploadImage={onUploadImage}
        isUploading={isUploading}
      />
    </>,
  );
  return { editor: screen.getByTestId('signature-content-editor'), onUploadImage };
}

/** Puts the caret at the end of the editor's text. */
function placeCaret(editor: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(editor);
  range.collapse(false);
  const selection = document.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

const png = (name = 'logo.png') => new File(['png'], name, { type: 'image/png' });
const insertedHtml = () => state.run.mock.calls.filter(([command]) => command === 'insertHTML').map(([, html]) => html);

beforeAll(installPointerPolyfills);

beforeEach(() => {
  state.run.mockReset();
  state.isActive.mockReset();
  state.isActive.mockReturnValue(false);
  state.toast.error.mockReset();
});

describe('SignatureContentEditor', () => {
  it('names the editor and its toolbar', () => {
    const { editor } = renderEditor();
    expect(editor).toHaveAccessibleName('Signature');
    expect(editor).toHaveAccessibleDescription('Shown at the end of your emails');
    expect(screen.getByRole('toolbar', { name: ts.formatting })).toHaveAttribute('aria-controls', editor.id);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('runs the formatting commands and shows whether bold is on', async () => {
    const user = userEvent.setup();
    renderEditor();
    state.isActive.mockImplementation((command: string) => command === 'bold');

    await user.click(screen.getByRole('button', { name: toolbar.bold }));
    expect(state.run).toHaveBeenCalledWith('bold', undefined);
    expect(screen.getByRole('button', { name: toolbar.bold })).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: toolbar.italic }));
    await user.click(screen.getByRole('button', { name: toolbar.underline }));
    await user.click(screen.getByRole('button', { name: toolbar.removeFormatting }));
    expect(state.run.mock.calls.map(([command]) => command)).toEqual(['bold', 'italic', 'underline', 'removeFormat']);
  });

  it('follows the caret: the toggles show the formatting where it is', () => {
    const { editor } = renderEditor();
    editor.innerHTML = '<i>Jo</i>';
    state.isActive.mockImplementation((command: string) => command === 'italic');

    // A selection outside the editor changes nothing.
    act(() => {
      placeCaret(screen.getByText('Signature'));
      document.dispatchEvent(new Event('selectionchange'));
    });
    expect(screen.getByRole('button', { name: toolbar.italic })).toHaveAttribute('aria-pressed', 'false');

    act(() => {
      placeCaret(editor);
      document.dispatchEvent(new Event('selectionchange'));
    });
    expect(screen.getByRole('button', { name: toolbar.italic })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: toolbar.bold })).toHaveAttribute('aria-pressed', 'false');
  });

  it('asks for a web address and links the selection to it', async () => {
    const user = userEvent.setup();
    const { editor } = renderEditor();
    editor.innerHTML = 'Visit us';
    placeCaret(editor);

    await user.click(screen.getByRole('button', { name: ts.insertLink }));
    const field = await screen.findByLabelText(ts.linkPrompt);
    expect(field).toHaveValue('https://');

    await user.clear(field);
    await user.type(field, 'acme.nl');
    await user.click(screen.getByRole('button', { name: ts.insert }));
    expect(await screen.findByRole('alert')).toHaveTextContent(ts.messages.invalidUrl);
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(state.run).not.toHaveBeenCalledWith('createLink', expect.anything());

    await user.clear(field);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.type(field, 'https://acme.nl{Enter}');

    expect(state.run).toHaveBeenCalledWith('createLink', 'https://acme.nl/');
    await waitFor(() => expect(screen.queryByLabelText(ts.linkPrompt)).not.toBeInTheDocument());
  });

  it('turns down other kinds of address and closes on Cancel', async () => {
    const user = userEvent.setup();
    renderEditor();

    await user.click(screen.getByRole('button', { name: ts.insertLink }));
    const field = await screen.findByLabelText(ts.linkPrompt);
    await user.clear(field);
    await user.type(field, 'javascript:alert(1){Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(ts.messages.invalidUrl);

    await user.click(screen.getByRole('button', { name: en.common.actions.cancel }));
    await waitFor(() => expect(screen.queryByLabelText(ts.linkPrompt)).not.toBeInTheDocument());
    expect(state.run).not.toHaveBeenCalled();
  });

  it('inserts an image from a web address where the caret was', async () => {
    const user = userEvent.setup();
    const { editor } = renderEditor();
    editor.innerHTML = 'Jo';
    let caretInEditor = false;
    state.run.mockImplementation(() => {
      caretInEditor = editor.contains(document.getSelection()?.anchorNode ?? null);
    });

    await user.click(screen.getByTestId('signature-image-btn'));
    const field = await screen.findByLabelText(ts.imagePrompt);
    await user.clear(field);
    await user.type(field, 'https://acme.nl/logo.png');
    await user.click(screen.getByRole('button', { name: ts.insert }));

    expect(insertedHtml()).toHaveLength(1);
    expect(insertedHtml()[0]).toContain('src="https://acme.nl/logo.png"');
    // No caret was saved, so the image goes at the end of the editor.
    expect(caretInEditor).toBe(true);
  });

  it('opens the file picker from the image popover', async () => {
    const user = userEvent.setup();
    renderEditor();
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    const click = vi.spyOn(input as HTMLInputElement, 'click');

    await user.click(screen.getByTestId('signature-image-btn'));
    await user.click(await screen.findByTestId('signature-image-upload-btn'));

    expect(click).toHaveBeenCalledTimes(1);
    expect(input).toHaveAttribute('accept', 'image/png,image/jpeg,image/gif,image/webp');
  });

  it('uploads the picked images and inserts them, skipping other files', async () => {
    const { onUploadImage } = renderEditor();
    const input = document.querySelector<HTMLInputElement>('input[type="file"]') as HTMLInputElement;

    fireEvent.change(input, { target: { files: [png('a.png'), new File(['x'], 'notes.txt', { type: 'text/plain' })] } });

    await waitFor(() => expect(insertedHtml()).toHaveLength(1));
    expect(onUploadImage).toHaveBeenCalledTimes(1);
    expect(insertedHtml()[0]).toContain('src="https://storage.test/a.png"');
  });

  it('does nothing when no image was picked', () => {
    const { onUploadImage } = renderEditor();
    const input = document.querySelector<HTMLInputElement>('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['x'], 'notes.txt', { type: 'text/plain' })] } });
    expect(onUploadImage).not.toHaveBeenCalled();
  });

  it('says why an upload failed', async () => {
    const onUploadImage = vi
      .fn()
      .mockRejectedValueOnce(new SignatureImageError('That image is larger than 2 MB.'))
      .mockRejectedValueOnce(new Error('network down'));
    renderEditor({ onUploadImage });
    const input = document.querySelector<HTMLInputElement>('input[type="file"]') as HTMLInputElement;

    fireEvent.change(input, { target: { files: [png('big.png'), png('b.png')] } });

    await waitFor(() => expect(state.toast.error).toHaveBeenCalledTimes(2));
    expect(state.toast.error).toHaveBeenNthCalledWith(1, 'That image is larger than 2 MB.');
    expect(state.toast.error).toHaveBeenNthCalledWith(2, ts.messages.imageUploadFailed);
    expect(insertedHtml()).toHaveLength(0);
  });

  it('uploads an image pasted on its own', async () => {
    const { editor, onUploadImage } = renderEditor();
    fireEvent.paste(editor, { clipboardData: { files: [png('shot.png')], getData: () => '' } });

    await waitFor(() => expect(insertedHtml()).toHaveLength(1));
    expect(onUploadImage).toHaveBeenCalledTimes(1);
    expect(insertedHtml()[0]).toContain('src="https://storage.test/shot.png"');
  });

  it('keeps a pasted signature, minus anything unsafe', () => {
    const { editor, onUploadImage } = renderEditor();
    const html = '<b>Jo Smith</b><script>alert(1)</script><img src="https://acme.nl/logo.png" onerror="alert(1)">';
    fireEvent.paste(editor, { clipboardData: { files: [png()], getData: () => html } });

    expect(onUploadImage).not.toHaveBeenCalled();
    expect(insertedHtml()).toHaveLength(1);
    expect(insertedHtml()[0]).toContain('<b>Jo Smith</b>');
    expect(insertedHtml()[0]).not.toContain('script');
    expect(insertedHtml()[0]).not.toContain('onerror');
  });

  it('leaves plain-text pastes to the browser', () => {
    const { editor } = renderEditor();
    const pasted = fireEvent.paste(editor, { clipboardData: { files: [], getData: () => '' } });
    expect(pasted).toBe(true);
    expect(state.run).not.toHaveBeenCalled();
  });

  it('uploads dropped images and ignores other drops', async () => {
    const { editor, onUploadImage } = renderEditor();

    expect(fireEvent.drop(editor, { dataTransfer: { files: [] } })).toBe(true);
    expect(onUploadImage).not.toHaveBeenCalled();

    fireEvent.drop(editor, { dataTransfer: { files: [png('drop.png')] } });
    await waitFor(() => expect(insertedHtml()).toHaveLength(1));
    expect(insertedHtml()[0]).toContain('src="https://storage.test/drop.png"');
  });

  it('shows an upload in progress and blocks another', async () => {
    const user = userEvent.setup();
    renderEditor({ isUploading: true });
    expect(screen.getByRole('status')).toHaveTextContent(ts.uploading);

    await user.click(screen.getByTestId('signature-image-btn'));
    expect(await screen.findByTestId('signature-image-upload-btn')).toBeDisabled();
  });
});
