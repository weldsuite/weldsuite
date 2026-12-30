import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import { createBlankDefinition, formThemeTokensSchema, type FormDefinition, type FormThemeTokens } from '@weldsuite/forms-engine';
import type { FormEditor } from '../editor-context';
import { THEME_PRESETS } from '../../lib/theme-presets';
import { DesignPanel, useFormDesign } from './design-panel';

const m = vi.hoisted(() => ({ canManage: true, updateTheme: vi.fn(), createTheme: vi.fn() }));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => m.canManage }));
vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ t: en }),
}));

const brand = { ...formThemeTokensSchema.parse({}), radius: 'full' as const };
vi.mock('@/hooks/queries/use-weldforms-queries', () => ({
  useFormThemes: () => ({ data: [{ id: 'fth_1', name: 'Brand', isDefault: true, tokens: brand }], isLoading: false }),
  useFormsSettings: () => ({ data: { defaultThemeId: 'fth_1' } }),
  useCreateFormTheme: () => ({ mutateAsync: m.createTheme, isPending: false }),
  useUpdateFormTheme: () => ({ mutateAsync: m.updateTheme, isPending: false }),
}));

let editor: FormEditor;
vi.mock('../editor-context', () => ({
  useFormEditor: () => editor,
}));

vi.mock('../../components/theme-tokens-editor', () => ({
  ThemeSwatch: () => null,
  ThemeTokensEditor: ({ tokens, onChange }: { tokens: FormThemeTokens; onChange: (tokens: FormThemeTokens) => void }) => (
    <button type="button" onClick={() => onChange({ ...tokens, fontSize: 'large' })}>
      tokens editor
    </button>
  ),
}));

const td = en.weldforms.design;

let shown: FormThemeTokens;
/** The panel as a page holds it: the page keeps the design, and may hide the panel. */
function Page({ open = true }: Readonly<{ open?: boolean }>) {
  const design = useFormDesign();
  shown = design.tokens;
  return open ? <DesignPanel design={design} /> : null;
}

describe('DesignPanel', () => {
  beforeEach(() => {
    m.canManage = true;
    m.updateTheme.mockReset().mockResolvedValue({});
    const fake = {
      definition: createBlankDefinition(),
      draft: { themeId: null },
      canEdit: true,
      editDraft: vi.fn(),
      editDefinition: vi.fn((recipe: (d: FormDefinition) => FormDefinition) => {
        fake.definition = recipe(fake.definition);
      }),
    };
    editor = fake as unknown as FormEditor;
  });

  it('shows the theme and presentation settings', () => {
    render(<Page />);
    expect(screen.getByRole('heading', { name: td.theme })).toBeTruthy();
    expect(screen.getByRole('heading', { name: td.presentation })).toBeTruthy();
    expect(shown).toEqual(brand);
  });

  it('changes how the form behaves', () => {
    render(<Page />);
    const before = editor.definition.presentation.showQuestionNumbers;
    fireEvent.click(screen.getByRole('switch', { name: td.questionNumbers }));
    expect(editor.definition.presentation.showQuestionNumbers).toBe(!before);
  });

  it('keeps what is being customised while the panel is away', () => {
    const view = render(<Page />);
    fireEvent.click(screen.getByRole('button', { name: td.presets.midnight }));
    fireEvent.click(screen.getByRole('button', { name: 'tokens editor' }));
    view.rerender(<Page open={false} />);
    expect(shown).toEqual({ ...THEME_PRESETS.midnight, fontSize: 'large' });
    view.rerender(<Page />);
    expect(screen.getByRole('heading', { name: td.customiseTitle })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: en.common.actions.cancel }));
    expect(shown).toEqual(brand);
  });

  it('saves a customised theme over the one it started from', async () => {
    render(<Page />);
    fireEvent.click(screen.getByRole('button', { name: td.customise }));
    fireEvent.click(screen.getByRole('button', { name: 'tokens editor' }));
    fireEvent.click(screen.getByRole('button', { name: td.saveToTheme.replace('{name}', 'Brand') }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: td.customiseTitle })).toBeNull());
    expect(m.updateTheme).toHaveBeenCalledWith({ id: 'fth_1', tokens: { ...brand, fontSize: 'large' } });
  });
});
