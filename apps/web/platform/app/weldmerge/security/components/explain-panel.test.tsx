import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import { ApiError } from '@weldsuite/api-client';
import type { MergeFindingDetail } from '@weldsuite/app-api-client/schemas/weldmerge-security';
import { ExplainPanel } from './explain-panel';

const state = vi.hoisted(() => ({
  explain: { isPending: false, isError: false, error: null as unknown, data: undefined as unknown, mutate: vi.fn() },
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en' }) };
});
vi.mock('@/hooks/queries/use-merge-security-queries', () => ({ useExplainMergeFinding: () => state.explain }));

const ta = en.weldmerge.security.detail.ai;

/** Only `id` and `kind` matter to the panel. */
const finding = (kind: MergeFindingDetail['kind']) => ({ id: 'mfd_1', kind }) as MergeFindingDetail;

beforeEach(() => {
  state.explain = { isPending: false, isError: false, error: null, data: undefined, mutate: vi.fn() };
});

describe('ExplainPanel', () => {
  it('says secrets never go to AI instead of offering the buttons', () => {
    render(<ExplainPanel finding={finding('secret')} />);
    expect(screen.getByText(ta.secretsNever)).toBeTruthy();
    expect(screen.queryByText(ta.explain)).toBeNull();
  });

  it('asks for an explanation and for a fix', () => {
    render(<ExplainPanel finding={finding('dependency')} />);
    expect(screen.getByText(ta.cost)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: ta.explain }));
    expect(state.explain.mutate).toHaveBeenLastCalledWith({ id: 'mfd_1', input: { mode: 'explain' } });
    fireEvent.click(screen.getByRole('button', { name: ta.fix }));
    expect(state.explain.mutate).toHaveBeenLastCalledWith({ id: 'mfd_1', input: { mode: 'fix' } });
  });

  it('says it is working and disables the buttons while pending', () => {
    state.explain.isPending = true;
    render(<ExplainPanel finding={finding('dependency')} />);
    expect(screen.getByText(ta.working)).toBeTruthy();
    expect((screen.getByRole('button', { name: ta.explain }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: ta.fix }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows the answer with the model that wrote it', () => {
    state.explain.data = { text: 'Upgrade **lodash** now', model: 'mistral-large' };
    render(<ExplainPanel finding={finding('dependency')} />);
    expect(screen.getByText('lodash')).toBeTruthy();
    expect(screen.getByText(ta.model.replace('{model}', 'mistral-large'))).toBeTruthy();
  });

  it.each([
    [402, ta.outOfCredits],
    [503, ta.unavailable],
    [500, ta.failed],
  ])('explains a %s failure', (status, message) => {
    state.explain.isError = true;
    state.explain.error = new ApiError('boom', status);
    render(<ExplainPanel finding={finding('code')} />);
    expect(screen.getByText(message)).toBeTruthy();
  });

  it('falls back to the generic failure for an error that is not an API error', () => {
    state.explain.isError = true;
    state.explain.error = new Error('network');
    render(<ExplainPanel finding={finding('code')} />);
    expect(screen.getByText(ta.failed)).toBeTruthy();
  });
});
