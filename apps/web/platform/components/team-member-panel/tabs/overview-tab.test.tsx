import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { MemberProfile } from '@weldsuite/core-api-client/schemas/member-profile';

const m = vi.hoisted(() => ({ save: vi.fn(), toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock('sonner', () => ({ toast: m.toast }));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/hooks/queries/use-team-queries', () => ({ useUpdateMemberProfile: () => ({ mutateAsync: m.save }) }));
vi.mock('@/contexts/compose-context', () => ({ useComposeSafe: () => null }));
vi.mock('./notes-tab', () => ({ NotesTab: () => null }));
vi.mock('@/components/objects/_shared/property-row', () => ({
  PropertyRow: ({ label, value, onSave }: { label: string; value?: string | null; onSave?: (next: string | null) => void }) => (
    <input aria-label={label} defaultValue={value ?? ''} onBlur={(e) => onSave?.(e.target.value.trim() || null)} />
  ),
}));

import { OverviewTab } from './overview-tab';

const profile = { userId: 'user_1', canEdit: true, hoursPerWeek: '40.00', timezone: 'Europe/Amsterdam' } as unknown as MemberProfile;

function type(text: string) {
  render(<OverviewTab profile={profile} />);
  const field = screen.getByLabelText('sweep.shared.hoursPerWeek');
  fireEvent.change(field, { target: { value: text } });
  fireEvent.blur(field);
}

beforeEach(() => {
  m.save.mockReset().mockResolvedValue({});
  m.toast.error.mockReset();
});

describe('OverviewTab hours per week (TASK-983)', () => {
  it('reads a decimal comma', async () => {
    type('37,5');
    await waitFor(() => expect(m.save).toHaveBeenCalledWith({ hoursPerWeek: 37.5 }));
  });

  it.each(['a lot', '200'])('refuses %s and keeps what was stored', (text) => {
    type(text);
    expect(m.toast.error).toHaveBeenCalledWith('sweep.shared.hoursPerWeekInvalid');
    expect(m.save).not.toHaveBeenCalled();
  });

  it('clears the hours when the field is emptied', async () => {
    type('');
    await waitFor(() => expect(m.save).toHaveBeenCalledWith({ hoursPerWeek: null }));
  });
});
