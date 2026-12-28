import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';
import { createBlankDefinition, createField } from '@weldsuite/forms-engine';
import type { FormDetail } from '@weldsuite/app-api-client/schemas/weldforms';
import { removeBlock } from '../lib/blocks';
import { FormEditorProvider, useFormEditor } from './editor-context';

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en }) };
});
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ weldforms: { update: vi.fn(() => new Promise(() => undefined)) } }) }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(() => 'removed'), { dismiss: vi.fn(), warning: vi.fn() }) }));

const question = createField('short_text', { title: 'Your name' });
const form = {
  id: 'frm_1',
  title: 'Survey',
  revision: 1,
  settings: {},
  definition: { ...createBlankDefinition(), blocks: [question] },
  permissions: { edit: true },
} as unknown as FormDetail;

function setup() {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <FormEditorProvider form={form}>{children}</FormEditorProvider>
    </QueryClientProvider>
  );
  return renderHook(() => useFormEditor(), { wrapper }).result;
}

const pressUndo = () => {
  const options = vi.mocked(toast).mock.lastCall?.[1] as unknown as { action: { onClick: () => void } };
  options.action.onClick();
};

describe('removeWithUndo', () => {
  beforeEach(() => vi.clearAllMocks());

  it('brings the question and the selection back from the message', () => {
    const editor = setup();
    act(() => editor.current.select({ kind: 'block', id: question.id }));
    act(() => {
      editor.current.removeWithUndo((d) => removeBlock(d, question.id), 'Question deleted');
      editor.current.select(null);
    });
    expect(editor.current.definition.blocks).toHaveLength(0);
    expect(toast).toHaveBeenCalledWith('Question deleted', expect.anything());
    act(pressUndo);
    expect(editor.current.definition.blocks[0]?.id).toBe(question.id);
    expect(editor.current.selection).toEqual({ kind: 'block', id: question.id });
  });

  it('takes the message away with the next edit, which its Undo would otherwise undo instead', () => {
    const editor = setup();
    act(() => editor.current.removeWithUndo((d) => removeBlock(d, question.id), 'Question deleted'));
    expect(toast.dismiss).not.toHaveBeenCalled();
    act(() => editor.current.setTitle('Other name'));
    expect(toast.dismiss).toHaveBeenCalledWith('removed');
    act(pressUndo);
    expect(editor.current.draft.title).toBe('Other name');
  });
});
