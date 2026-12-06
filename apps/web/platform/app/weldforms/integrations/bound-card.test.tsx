import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { FormDetail } from '@weldsuite/app-api-client/schemas/weldforms';
import { en } from '@weldsuite/i18n/locales/en';
import { BoundCard } from './bound-card';

const tb = en.weldformsResults.integrations.bound;
const save = vi.fn();

vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: en, format: (s: string) => s }) }));
vi.mock('@/hooks/queries/use-bound-queries', () => ({
  useBoundTopics: () => ({
    isLoading: false,
    data: [
      { id: 'btop_1', name: 'Newsletter', archivedAt: null },
      { id: 'btop_2', name: 'Old news', archivedAt: '2026-01-01T00:00:00Z' },
    ],
  }),
}));
vi.mock('./use-integration', () => ({
  useIntegration: () => ({ save, runTest: vi.fn(), remove: vi.fn(), saving: false, testing: false, removing: false }),
}));
// The card frame and the question pickers are covered on their own; these stand in for them here.
vi.mock('./integration-card', () => ({
  IntegrationCard: ({ canSave, onSave, children }: { canSave: boolean; onSave: () => void; children: ReactNode }) => (
    <div>
      {children}
      <button disabled={!canSave} onClick={onSave}>
        save
      </button>
    </div>
  ),
}));
vi.mock('./field-select', () => ({
  fieldsOfTypes: () => [{ id: 'b_ok', title: 'Send me the newsletter' }],
  FieldSelect: ({ id, value, onChange }: { id: string; value?: string; onChange: (v: string | undefined) => void }) => (
    <button data-testid={id} onClick={() => onChange(id === 'bound-email' ? 'b_email' : 'b_ok')}>
      {value ?? 'choose'}
    </button>
  ),
}));

const form = { id: 'frm_1', definition: { blocks: [] } } as unknown as FormDetail;

describe('BoundCard', () => {
  beforeEach(() => {
    cleanup();
    save.mockClear();
  });

  it('lists only the topics that are not archived', () => {
    render(<BoundCard form={form} integration={null} onBack={vi.fn()} />);
    expect(screen.getByLabelText('Newsletter')).toBeTruthy();
    expect(screen.queryByLabelText('Old news')).toBeNull();
  });

  it('saves only with a topic, an email question, a consent question and the consent text', () => {
    render(<BoundCard form={form} integration={null} onBack={vi.fn()} />);
    const saveButton = screen.getByRole('button', { name: 'save' }) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('Newsletter'));
    fireEvent.click(screen.getByTestId('bound-email'));
    expect(saveButton.disabled).toBe(true);
    // Choosing the consent question brings its own wording as the consent text.
    fireEvent.click(screen.getByTestId('bound-consent'));
    expect((screen.getByLabelText(tb.consentText) as HTMLTextAreaElement).value).toBe('Send me the newsletter');
    expect(saveButton.disabled).toBe(false);
    fireEvent.click(saveButton);
    expect(save).toHaveBeenCalledWith('bound', true, {
      topicIds: ['btop_1'],
      emailFieldId: 'b_email',
      consentFieldId: 'b_ok',
      consentText: 'Send me the newsletter',
    });
  });
});
