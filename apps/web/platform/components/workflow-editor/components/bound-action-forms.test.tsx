import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import { BoundSubscribeForm, BoundUnsubscribeForm } from './bound-action-forms';

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en' }) };
});
vi.mock('@/hooks/queries/use-bound-queries', () => ({
  useBoundTopics: () => ({ data: [{ id: 'btop_1', name: 'Newsletter', archivedAt: null }] }),
}));
// The variable picker is its own component; a plain input stands in for it here.
vi.mock('./localized-variable-input', () => ({
  VariableInput: ({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) => (
    <input value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} />
  ),
}));

const tb = en.weldconnect.actionConfigForm.bound;

describe('BoundSubscribeForm', () => {
  it('writes the address and the consent note into the step config', () => {
    const onChange = vi.fn();
    render(<BoundSubscribeForm config={{ doubleOptIn: true }} onChange={onChange} />);
    fireEvent.change(screen.getByPlaceholderText(tb.emailPlaceholder), { target: { value: '{{trigger.record.email}}' } });
    expect(onChange).toHaveBeenCalledWith({ doubleOptIn: true, email: '{{trigger.record.email}}' });
    fireEvent.change(screen.getByPlaceholderText(tb.consentNotePlaceholder), { target: { value: 'Trade fair' } });
    expect(onChange).toHaveBeenLastCalledWith({ doubleOptIn: true, consentNote: 'Trade fair' });
  });

  it('removes a name that is cleared and turns double opt-in off on request', () => {
    const onChange = vi.fn();
    render(<BoundSubscribeForm config={{ email: 'a@b.eu', firstName: 'Ada' }} onChange={onChange} />);
    fireEvent.change(screen.getByDisplayValue('Ada'), { target: { value: ' ' } });
    expect(onChange).toHaveBeenLastCalledWith({ email: 'a@b.eu' });
    fireEvent.click(screen.getByRole('switch'));
    expect(onChange).toHaveBeenLastCalledWith({ email: 'a@b.eu', firstName: 'Ada', doubleOptIn: false });
  });

  it('says the step runs as the workflow owner', () => {
    render(<BoundSubscribeForm config={{}} onChange={vi.fn()} />);
    expect(screen.getByText(tb.ownerHint)).toBeTruthy();
  });
});

describe('BoundUnsubscribeForm', () => {
  it('takes the address and offers every topic as the default choice', () => {
    const onChange = vi.fn();
    render(<BoundUnsubscribeForm config={{}} onChange={onChange} />);
    fireEvent.change(screen.getByPlaceholderText(tb.emailPlaceholder), { target: { value: 'a@b.eu' } });
    expect(onChange).toHaveBeenCalledWith({ email: 'a@b.eu' });
    expect(screen.getByText(tb.allTopics)).toBeTruthy();
  });
});
